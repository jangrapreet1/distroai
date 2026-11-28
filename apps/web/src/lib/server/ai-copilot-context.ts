import {
    computeDashboardData,
    type StandaloneStore,
} from "@/lib/server/standalone-store";

export function buildErpContextSnapshot(store: StandaloneStore): string {
    const dash = computeDashboardData(store);
    const org = Array.from(store.orgs.values())[0];
    const fmt = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

    const lowStock = store.products
        .filter((p) => p.totalQuantity <= p.minStockLevel)
        .map((p) => `${p.name} (SKU ${p.sku}: ${p.totalQuantity}/${p.minStockLevel} ${p.unit}, cost ₹${p.purchasePrice}, sell ₹${p.sellingPrice})`);

    const topDebtors = [...store.customers]
        .sort((a, b) => b.outstandingAmount - a.outstandingAmount)
        .slice(0, 6)
        .map((c) => `${c.name} (${c.city ?? "—"}): due ${fmt(c.outstandingAmount)} / limit ${fmt(c.creditLimit)}, score ${c.paymentScore}/100`);

    const productCatalog = store.products
        .slice(0, 12)
        .map((p) => `${p.name} [${p.sku}] — stock ${p.totalQuantity} ${p.unit} (min ${p.minStockLevel}), sell ₹${p.sellingPrice}, GST ${p.gstRate}%`);

    const recentOrders = store.orders
        .slice(0, 8)
        .map((o) => `${o.orderNumber} | ${o.customer.name} | ${o.status} | ${o.paymentStatus} | ${fmt(o.netAmount)}`);

    const unpaidInvoices = store.invoices
        .filter((i) => i.balanceAmount > 0)
        .slice(0, 8)
        .map((i) => `${i.invoiceNumber} | ${i.customer.name} | bal ${fmt(i.balanceAmount)} | due ${i.dueDate} | ${i.status}`);

    return [
        `Organization: ${org?.name ?? "DistroAI Distributor"} (${org?.sector ?? "FMCG"}, ${org?.city ?? "Pune"}, GSTIN ${org?.gstNumber ?? "N/A"})`,
        `Today's Revenue: ${fmt(dash.today.revenue)} (${dash.today.orders} orders)`,
        `Month-to-Date Revenue: ${fmt(dash.thisMonth.revenue)} (${dash.thisMonth.orders} orders)`,
        `Total Market Receivables: ${fmt(dash.collections.totalOutstanding)} against ${fmt(dash.collections.totalCredit)} credit limit (Credit Risk Score ${dash.creditRisk.score}/100, Avg DSO ${dash.creditRisk.avgDsoDays} days)`,
        `Low-Stock SKUs (${lowStock.length}): ${lowStock.length > 0 ? lowStock.join("; ") : "None"}`,
        `Top Retailer Receivables:\n- ${topDebtors.join("\n- ")}`,
        `Active Catalog (${store.products.length} total SKUs):\n- ${productCatalog.join("\n- ")}`,
        `Recent Orders (${store.orders.length} total):\n- ${recentOrders.join("\n- ")}`,
        `Open Invoices:\n- ${unpaidInvoices.length > 0 ? unpaidInvoices.join("\n- ") : "None"}`,
    ].join("\n\n");
}

const PLACEHOLDER_KEY_PATTERNS = [
    /^MY_GEMINI_API_KEY$/i,
    /^YOUR[_-]?.*API[_-]?KEY$/i,
    /^REPLACE[_-]?ME$/i,
    /^PLACEHOLDER$/i,
    /^DUMMY/i,
    /^CHANGEME$/i,
    /^TEST[_-]?KEY$/i,
];

export function isPlaceholderGeminiKey(apiKey: string | undefined | null): boolean {
    const trimmed = apiKey?.trim() ?? "";
    if (!trimmed) return true;
    return PLACEHOLDER_KEY_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function unwrapNestedErrorPayload(raw: string): {
    message: string;
    status?: string;
    code?: number;
    reason?: string;
} {
    let current = raw.trim();
    let status: string | undefined;
    let code: number | undefined;
    let reason: string | undefined;

    for (let depth = 0; depth < 4; depth += 1) {
        if (!current.startsWith("{")) break;
        try {
            const parsed = JSON.parse(current) as Record<string, unknown>;
            const errObj =
                parsed.error && typeof parsed.error === "object"
                    ? (parsed.error as Record<string, unknown>)
                    : parsed;

            if (typeof errObj.code === "number") code = errObj.code;
            if (typeof errObj.status === "string") status = errObj.status;

            if (Array.isArray(errObj.details)) {
                for (const detail of errObj.details) {
                    if (detail && typeof detail === "object" && typeof (detail as Record<string, unknown>).reason === "string") {
                        reason = String((detail as Record<string, unknown>).reason);
                    }
                }
            }

            if (typeof errObj.message === "string" && errObj.message.trim()) {
                current = errObj.message.trim();
                continue;
            }
            break;
        } catch {
            break;
        }
    }

    return { message: current, status, code, reason };
}

export function formatGeminiError(err: unknown): string {
    const rawMessage = err instanceof Error ? err.message : typeof err === "string" ? err : "";
    const parsed = unwrapNestedErrorPayload(rawMessage);
    const combined = `${parsed.reason ?? ""} ${parsed.status ?? ""} ${parsed.message}`.toUpperCase();

    if (
        combined.includes("API_KEY_INVALID") ||
        combined.includes("API KEY NOT VALID") ||
        combined.includes("GEMINI_API_KEY IS NOT CONFIGURED") ||
        combined.includes("PERMISSION_DENIED") ||
        parsed.code === 403
    ) {
        return "Gemini API key is missing or invalid. Please check or select a valid API key in **Settings > Secrets**, then retry.";
    }

    if (
        combined.includes("RESOURCE_EXHAUSTED") ||
        combined.includes("QUOTA") ||
        parsed.code === 429
    ) {
        return "Gemini API rate limit or quota has been reached. Please retry shortly or select a billing-enabled API key in **Settings > Secrets**.";
    }

    if (combined.includes("NOT_FOUND") || parsed.code === 404) {
        return "The configured Gemini model was not found or is currently unavailable. Please retry in a moment.";
    }

    if (
        combined.includes("UNAVAILABLE") ||
        combined.includes("HIGH DEMAND") ||
        parsed.code === 503
    ) {
        return "Gemini AI is experiencing temporary high demand. Please click Retry in a moment.";
    }

    if (parsed.message && !parsed.message.startsWith("{")) {
        return `Gemini AI error: ${parsed.message}`;
    }

    return "Gemini AI could not complete your request right now. Please try again.";
}

export function isTransientGeminiError(err: unknown): boolean {
    const rawMessage = err instanceof Error ? err.message : typeof err === "string" ? err : "";
    const parsed = unwrapNestedErrorPayload(rawMessage);
    const combined = `${parsed.reason ?? ""} ${parsed.status ?? ""} ${parsed.message}`.toUpperCase();
    return (
        parsed.code === 503 ||
        parsed.code === 500 ||
        combined.includes("UNAVAILABLE") ||
        combined.includes("HIGH DEMAND") ||
        combined.includes("INTERNAL") ||
        combined.includes("TRY AGAIN LATER")
    );
}


