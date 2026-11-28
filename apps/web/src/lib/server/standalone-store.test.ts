import fs from "fs";
import os from "os";
import path from "path";
import {
    deserializeStandaloneStore,
    getStandaloneStore,
    loadStandaloneStoreFromDisk,
    persistStandaloneStore,
    serializeStandaloneStore,
} from "./standalone-store";
import {
    buildErpContextSnapshot,
    formatGeminiError,
    isPlaceholderGeminiKey,
    isTransientGeminiError,
} from "./ai-copilot-context";

describe("standalone-store persistence & ERP AI grounding", () => {
    it("persists Maps, customers, orders, and AI history to disk and reloads cleanly", () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "distroai-store-test-"));
        const storeFile = path.join(tmpDir, "store.json");

        try {
            const store = getStandaloneStore();
            const originalCustomerCount = store.customers.length;
            const testCustomerId = `cust-persist-${Date.now()}`;

            store.customers.push({
                id: testCustomerId,
                name: "Kalyani Traders Test",
                city: "Nashik",
                type: "RETAILER",
                status: "ACTIVE",
                isActive: true,
                creditLimit: 50000,
                outstandingAmount: 12500,
                paymentScore: 88,
                totalOrders: 1,
                createdAt: new Date().toISOString(),
            });
            store.aiHistory.push({
                id: "ai-persist-1",
                sessionId: "sess-persist",
                query: "Aaj ka collection plan batao",
                response: "Follow up with Kalyani Traders Test for ₹12,500.",
                createdAt: new Date().toISOString(),
            });

            const saved = persistStandaloneStore(store, storeFile);
            expect(saved).toBe(true);
            expect(fs.existsSync(storeFile)).toBe(true);

            const reloaded = loadStandaloneStoreFromDisk(storeFile);
            expect(reloaded).not.toBeNull();
            expect(reloaded!.orgs instanceof Map).toBe(true);
            expect(reloaded!.users instanceof Map).toBe(true);
            expect(reloaded!.customers.length).toBe(originalCustomerCount + 1);
            expect(reloaded!.customers.some((c) => c.id === testCustomerId)).toBe(true);
            expect(reloaded!.aiHistory.some((h) => h.id === "ai-persist-1")).toBe(true);

            // Restore in-memory singleton mutations from test
            store.customers = store.customers.filter((c) => c.id !== testCustomerId);
            store.aiHistory = store.aiHistory.filter((h) => h.id !== "ai-persist-1");
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it("rejects malformed serialized snapshots gracefully", () => {
        expect(deserializeStandaloneStore(null)).toBeNull();
        expect(deserializeStandaloneStore({ bad: true })).toBeNull();

        const snapshot = serializeStandaloneStore(getStandaloneStore());
        const hydrated = deserializeStandaloneStore(snapshot);
        expect(hydrated).not.toBeNull();
        expect(hydrated!.orgs.size).toBeGreaterThan(0);
    });

    it("builds a live ERP context snapshot grounded in store data", () => {
        const store = getStandaloneStore();
        const context = buildErpContextSnapshot(store);

        expect(context).toContain("Sharma FMCG Distributors");
        expect(context).toContain("Total Market Receivables");
        expect(context).toContain("Low-Stock SKUs");
        expect(context).toContain("Gupta Kirana Mart");
        expect(context).toContain("Recent Orders");
    });

    it("detects missing or placeholder Gemini API keys", () => {
        expect(isPlaceholderGeminiKey(undefined)).toBe(true);
        expect(isPlaceholderGeminiKey("")).toBe(true);
        expect(isPlaceholderGeminiKey("MY_GEMINI_API_KEY")).toBe(true);
        expect(isPlaceholderGeminiKey("YOUR_GEMINI_API_KEY")).toBe(true);
        expect(isPlaceholderGeminiKey("AIzaSyD-example-real-key-1234567890")).toBe(false);
    });

    it("formats nested Gemini RPC errors into clean, actionable messages", () => {
        const doubleEncodedApiKeyError = new Error(
            JSON.stringify({
                error: {
                    message: JSON.stringify({
                        error: {
                            code: 400,
                            message: "API key not valid. Please pass a valid API key.",
                            status: "INVALID_ARGUMENT",
                            details: [
                                {
                                    "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                                    reason: "API_KEY_INVALID",
                                },
                            ],
                        },
                    }),
                    code: 400,
                    status: "Bad Request",
                },
            }),
        );

        const formattedInvalid = formatGeminiError(doubleEncodedApiKeyError);
        expect(formattedInvalid).toContain("Settings > Secrets");
        expect(formattedInvalid).not.toContain("{");

        const quotaErr = new Error(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } }));
        expect(formatGeminiError(quotaErr)).toContain("quota");

        const notFoundErr = new Error(JSON.stringify({ error: { code: 404, status: "NOT_FOUND", message: "Model not found" } }));
        expect(formatGeminiError(notFoundErr)).toContain("not found");

        const plainErr = new Error("Network socket hung up");
        expect(formatGeminiError(plainErr)).toBe("Gemini AI error: Network socket hung up");

        const demandErr = new Error(
            JSON.stringify({
                error: {
                    code: 503,
                    status: "UNAVAILABLE",
                    message: "This model is currently experiencing high demand. Please try again later.",
                },
            }),
        );
        expect(isTransientGeminiError(demandErr)).toBe(true);
        expect(isTransientGeminiError(doubleEncodedApiKeyError)).toBe(false);
        expect(formatGeminiError(demandErr)).toContain("high demand");
    });

    it("returns contextual loading status labels for slash commands and general queries", async () => {
        const { getLoadingStatusLabel } = await import("@/components/ai/ai-types");
        expect(getLoadingStatusLabel("/order new")).toBe("Preparing new order workflow...");
        expect(getLoadingStatusLabel("/payment pending")).toBe("Checking pending dues & payments...");
        expect(getLoadingStatusLabel("/remind")).toBe("Preparing payment reminders...");
        expect(getLoadingStatusLabel("Which products will stock out?")).toBe("Checking live inventory...");
        expect(getLoadingStatusLabel("Hello")).toBe("Thinking...");
    });

    it("computes complete P&L and Aging report structures from standalone store", async () => {
        const { computePnLReport, computeAgingReport } = await import("./standalone-reports");
        const store = getStandaloneStore();

        const pnl = computePnLReport(store);
        expect(typeof pnl.revenue).toBe("number");
        expect(typeof pnl.cogs).toBe("number");
        expect(typeof pnl.grossProfit).toBe("number");
        expect(typeof pnl.grossMargin).toBe("number");
        expect(typeof pnl.netProfit).toBe("number");
        expect(typeof pnl.netMargin).toBe("number");
        expect(typeof pnl.expenses.total).toBe("number");
        expect(pnl.expenses.byCategory).toBeDefined();
        expect(pnl.grossProfit).toBe(pnl.revenue - pnl.cogs);
        expect(pnl.netProfit).toBe(pnl.grossProfit - pnl.expenses.total);

        const aging = computeAgingReport(store);
        expect(typeof aging.summary.totalOutstanding).toBe("number");
        expect(typeof aging.summary.invoiceCount).toBe("number");
        expect(Array.isArray(aging.customers)).toBe(true);
    });
});

