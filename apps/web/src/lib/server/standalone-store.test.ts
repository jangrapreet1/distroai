import fs from "fs";
import os from "os";
import path from "path";
import {
    buildCustomerLedger,
    buildCustomerStatement,
    computeCustomerPaymentScore,
    computeDashboardData,
    deserializeStandaloneStore,
    getStandaloneStore,
    loadStandaloneStoreFromDisk,
    persistStandaloneStore,
    recalculateCustomerBalance,
    serializeStandaloneStore,
} from "./standalone-store";
import { buildStatementPdfBuffer } from "./standalone-pdf";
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
        const base = getStandaloneStore();
        const store = {
            ...base,
            orgs: new Map([
                [
                    "org-test-1",
                    {
                        id: "org-test-1",
                        name: "Sharma FMCG Distributors",
                        plan: "PRO",
                        businessType: "FMCG",
                        gstNumber: "27AABCS1429B1ZB",
                        city: "Pune",
                        state: "Maharashtra",
                        slug: "sharma-fmcg",
                        settings: {},
                    },
                ],
            ]),
            customers: [
                {
                    id: "cust-test-1",
                    name: "Gupta Kirana Mart",
                    city: "Pune",
                    type: "RETAILER",
                    status: "ACTIVE",
                    isActive: true,
                    creditLimit: 50000,
                    outstandingAmount: 18500,
                    paymentScore: 84,
                    totalOrders: 1,
                    createdAt: new Date().toISOString(),
                },
            ],
        };
        const context = buildErpContextSnapshot(store);

        expect(context).toContain("Sharma FMCG Distributors");
        expect(context).toContain("Total Market Receivables");
        expect(context).toContain("Low-Stock SKUs");
        expect(context).toContain("Gupta Kirana Mart");
        expect(context).toContain("Recent Orders");
    });

    it("returns zeroed dashboard metrics with no fabricated sales when transactional data is empty", () => {
        const base = getStandaloneStore();
        const emptyStore = {
            ...base,
            customers: [],
            products: [],
            orders: [],
            invoices: [],
            payments: [],
            transactions: [],
            purchaseOrders: [],
            creditNotes: [],
        };
        const dash = computeDashboardData(emptyStore);

        expect(dash.today).toEqual({ revenue: 0, orders: 0 });
        expect(dash.thisMonth).toEqual({ revenue: 0, orders: 0 });
        expect(dash.collections).toEqual({ totalOutstanding: 0, totalCredit: 0 });
        expect(dash.inventory).toEqual({ lowStockCount: 0 });
        expect(dash.topProducts).toEqual([]);
        expect(dash.topCustomers).toEqual([]);
        expect(dash.recentOrders).toEqual([]);
        expect(dash.funnel).toEqual({
            totalVisits: 0,
            totalVisitsAmount: 0,
            totalOrders: 0,
            totalOrdersAmount: 0,
            totalDispatched: 0,
            totalDispatchedAmount: 0,
            totalReconciled: 0,
            totalReconciledAmount: 0,
            avgAiTranscriptionTime: 0,
            upiInstantCaptureRate: 0,
        });
        expect(dash.creditRisk).toEqual({
            score: 100,
            totalOutstanding: 0,
            totalCreditLimit: 0,
            highRiskCount: 0,
            avgDsoDays: 0,
        });
    });

    it("calculates customer paymentScore dynamically from outstanding balance, credit limit, and aging debt", () => {
        const base = getStandaloneStore();
        const overLimitCustomer = {
            id: "cust-risk",
            name: "Sunny",
            type: "INDIVIDUAL",
            status: "ACTIVE",
            isActive: true,
            creditLimit: 50000,
            outstandingAmount: 99597,
            paymentScore: 85,
            totalOrders: 0,
            createdAt: new Date().toISOString(),
        };
        const cleanCustomer = {
            id: "cust-clean",
            name: "kkk",
            type: "RETAILER",
            status: "ACTIVE",
            isActive: true,
            creditLimit: 50000,
            outstandingAmount: 0,
            paymentScore: 85,
            totalOrders: 0,
            createdAt: new Date().toISOString(),
        };
        const store = {
            ...base,
            customers: [overLimitCustomer, cleanCustomer],
            transactions: [
                {
                    id: "tx-old",
                    customerId: "cust-risk",
                    type: "INVOICE" as const,
                    amount: 99597,
                    direction: "DEBIT" as const,
                    date: "2026-08-04",
                    description: "Goods Given",
                    createdAt: new Date().toISOString(),
                },
            ],
        };

        const riskScore = computeCustomerPaymentScore(store, overLimitCustomer);
        const cleanScore = computeCustomerPaymentScore(store, cleanCustomer);

        expect(riskScore).toBeLessThan(50);
        expect(cleanScore).toBe(85);
    });

    it("keeps historical running balances unchanged on newer payments, recalculates balance on delete, and generates RTK statement & PDF", () => {
        const base = getStandaloneStore();
        const org = Array.from(base.orgs.values())[0];
        const cust = {
            id: "cust-ledger-1",
            name: "Sunny",
            type: "INDIVIDUAL",
            status: "ACTIVE",
            isActive: true,
            creditLimit: 50000,
            outstandingAmount: 0,
            paymentScore: 85,
            totalOrders: 0,
            createdAt: "2026-08-01T00:00:00.000Z",
        };
        const store = {
            ...base,
            customers: [cust],
            transactions: [
                {
                    id: "tx-3",
                    customerId: "cust-ledger-1",
                    type: "PAYMENT" as const,
                    amount: 75000,
                    direction: "CREDIT" as const,
                    date: "2026-11-30",
                    description: "PAYMENT",
                    createdAt: "2026-11-30T10:00:00.000Z",
                },
                {
                    id: "tx-2",
                    customerId: "cust-ledger-1",
                    type: "SALE" as const,
                    amount: 550,
                    direction: "DEBIT" as const,
                    date: "2026-10-07",
                    description: "1 Bag type 3",
                    createdAt: "2026-10-07T10:00:00.000Z",
                },
                {
                    id: "tx-1",
                    customerId: "cust-ledger-1",
                    type: "SALE" as const,
                    amount: 99047,
                    direction: "DEBIT" as const,
                    date: "2026-08-04",
                    description: "Opening goods",
                    createdAt: "2026-08-04T10:00:00.000Z",
                },
            ],
        };

        recalculateCustomerBalance(store, "cust-ledger-1");
        expect(cust.outstandingAmount).toBe(24597);

        const ledger = buildCustomerLedger(store, "cust-ledger-1");
        expect(ledger.entries.map((e) => e.date)).toEqual(["2026-08-04", "2026-10-07", "2026-11-30"]);
        expect(ledger.entries[0].runningBalance).toBe(99047);
        expect(ledger.entries[1].runningBalance).toBe(99597); // Never altered by 2026-11-30 payment
        expect(ledger.entries[2].runningBalance).toBe(24597);
        expect(ledger.summary.totalGoodsGiven).toBe(99597);
        expect(ledger.summary.totalPaymentsReceived).toBe(75000);

        // Delete the payment -> current balance restores to 99597
        store.transactions = store.transactions.filter((t) => t.id !== "tx-3");
        recalculateCustomerBalance(store, "cust-ledger-1");
        expect(cust.outstandingAmount).toBe(99597);

        // Statement + PDF generation
        const statement = buildCustomerStatement(store, org, "cust-ledger-1");
        expect(statement).not.toBeNull();
        expect(statement!.rows.length).toBe(2);
        expect(statement!.summary.netBalance).toBe(99597);

        const pdfBuf = buildStatementPdfBuffer(statement!);
        expect(pdfBuf.subarray(0, 8).toString("ascii")).toBe("%PDF-1.4");
        expect(pdfBuf.toString("latin1")).toContain("%%EOF");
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

