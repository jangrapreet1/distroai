import { type StandaloneStore } from "@/lib/server/standalone-store";

export interface PnLReportResult {
    revenue: number;
    cogs: number;
    grossProfit: number;
    grossMargin: number;
    expenses: {
        total: number;
        byCategory: Record<string, number>;
    };
    netProfit: number;
    netMargin: number;
}

export interface AgingInvoiceRow {
    id: string;
    invoiceNumber: string;
    dueDate: string;
    daysOverdue: number;
    balanceAmount: number;
}

export interface AgingCustomerRow {
    customerId: string;
    customerName: string;
    current: number;
    "1-30": number;
    "31-60": number;
    "61-90": number;
    "90+": number;
    total: number;
    invoices: AgingInvoiceRow[];
}

export interface AgingReportResult {
    summary: {
        current: number;
        "1-30": number;
        "31-60": number;
        "61-90": number;
        "90+": number;
        totalOutstanding: number;
        invoiceCount: number;
    };
    customers: AgingCustomerRow[];
}

function isWithinRange(isoDate: string | undefined, startDate?: string | null, endDate?: string | null): boolean {
    if (!isoDate || (!startDate && !endDate)) return true;
    const day = isoDate.slice(0, 10);
    if (startDate && day < startDate) return false;
    if (endDate && day > endDate) return false;
    return true;
}

export function computePnLReport(
    store: StandaloneStore,
    startDate?: string | null,
    endDate?: string | null,
): PnLReportResult {
    const activeOrders = store.orders.filter(
        (o) => o.status !== "CANCELLED" && isWithinRange(o.createdAt, startDate, endDate),
    );
    const matchingExpenses = store.expenses.filter((e) =>
        isWithinRange(e.date || e.createdAt, startDate, endDate),
    );

    const revenue = Math.round(activeOrders.reduce((sum, o) => sum + Number(o.netAmount || 0), 0));

    // Estimate COGS from product purchase prices when matched, falling back to 80% of line total
    const productById = new Map(store.products.map((p) => [p.id, p]));
    let cogs = 0;
    for (const order of activeOrders) {
        if (order.items && order.items.length > 0) {
            for (const item of order.items) {
                const prod = productById.get(item.productId);
                if (prod && prod.purchasePrice > 0) {
                    cogs += prod.purchasePrice * item.quantity;
                } else {
                    cogs += Number(item.totalAmount || item.total || 0) * 0.8;
                }
            }
        } else {
            cogs += Number(order.netAmount || 0) * 0.8;
        }
    }
    cogs = Math.round(cogs);

    const grossProfit = revenue - cogs;
    const grossMargin = revenue > 0 ? Number(((grossProfit / revenue) * 100).toFixed(1)) : 0;

    const byCategory: Record<string, number> = {};
    let expensesTotal = 0;
    for (const exp of matchingExpenses) {
        const amt = Number(exp.amount || 0);
        const cat = exp.category || "OTHER";
        byCategory[cat] = (byCategory[cat] ?? 0) + amt;
        expensesTotal += amt;
    }
    expensesTotal = Math.round(expensesTotal);

    const netProfit = grossProfit - expensesTotal;
    const netMargin = revenue > 0 ? Number(((netProfit / revenue) * 100).toFixed(1)) : 0;

    return {
        revenue,
        cogs,
        grossProfit,
        grossMargin,
        expenses: {
            total: expensesTotal,
            byCategory,
        },
        netProfit,
        netMargin,
    };
}

export function computeAgingReport(store: StandaloneStore, now = new Date()): AgingReportResult {
    const summary = {
        current: 0,
        "1-30": 0,
        "31-60": 0,
        "61-90": 0,
        "90+": 0,
        totalOutstanding: 0,
        invoiceCount: 0,
    };

    const byCustomer = new Map<string, AgingCustomerRow>();

    for (const inv of store.invoices) {
        const balance = Number(inv.balanceAmount || 0);
        if (balance <= 0) continue;

        const dueMs = new Date(inv.dueDate).getTime();
        const diffDays = Number.isFinite(dueMs)
            ? Math.floor((now.getTime() - dueMs) / 86_400_000)
            : 0;
        const daysOverdue = Math.max(0, diffDays);

        const bucket: "current" | "1-30" | "31-60" | "61-90" | "90+" =
            daysOverdue <= 0
                ? "current"
                : daysOverdue <= 30
                  ? "1-30"
                  : daysOverdue <= 60
                    ? "31-60"
                    : daysOverdue <= 90
                      ? "61-90"
                      : "90+";

        summary[bucket] += balance;
        summary.totalOutstanding += balance;
        summary.invoiceCount += 1;

        const existing = byCustomer.get(inv.customerId) ?? {
            customerId: inv.customerId,
            customerName: inv.customer?.name ?? "Customer",
            current: 0,
            "1-30": 0,
            "31-60": 0,
            "61-90": 0,
            "90+": 0,
            total: 0,
            invoices: [],
        };

        existing[bucket] += balance;
        existing.total += balance;
        existing.invoices.push({
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            dueDate: inv.dueDate,
            daysOverdue,
            balanceAmount: balance,
        });
        byCustomer.set(inv.customerId, existing);
    }

    const customers = Array.from(byCustomer.values()).sort((a, b) => b.total - a.total);
    return { summary, customers };
}
