"use client";

import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
    ShoppingCart,
    IndianRupee,
    AlertTriangle,
    Package,
    RefreshCw,
    ArrowRight,
    Plus,
    QrCode,
    Sparkles,
    type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import apiClient from "@/lib/api-client";
import { getApiBaseUrl } from "@/lib/api-url";
import { useAuthStore } from "@/stores/auth.store";
import { toast } from "react-hot-toast";
import { formatDistanceToNow } from "date-fns";
import { useLanguage } from "@/contexts/LanguageContext";
import { KPICard, formatINR } from "@/components/dashboard/kpi-card";
import { SalesChart } from "@/components/dashboard/sales-chart";
import { AlertsFeed } from "@/components/dashboard/alerts-feed";
import { TopLists } from "@/components/dashboard/top-lists";
import { CreditRiskDial } from "@/components/dashboard/CreditRiskDial";
import { ConversionFunnel } from "@/components/dashboard/ConversionFunnel";
import { DashboardData } from "@/types/api";

export default function DashboardPage() {
    const user = useAuthStore((s) => s.user);
    const token = useAuthStore((s) => s.accessToken);
    const [chartRange, setChartRange] = useState<"7D" | "30D" | "90D">("30D");
    const { t } = useLanguage();

    const { data: dashboard, refetch, isLoading } = useQuery({
        queryKey: ["analytics", "dashboard"],
        queryFn: () => apiClient.get("/api/v1/analytics/dashboard").then((r) => r.data),
        retry: false,
    });

    useEffect(() => {
        if (!token) return;
        let eventSource: EventSource | null = null;
        try {
            const apiUrl = getApiBaseUrl();
            eventSource = new EventSource(`${apiUrl}/api/v1/events/stream?token=${token}`);

            eventSource.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    if (data.type) {
                        refetch();
                        toast(`Dashboard updated via ${data.type.replace(":", " ")}`, {
                            icon: "🔄",
                            id: "sse-update",
                        });
                    }
                } catch (e) {
                    // Ignore parse errors
                }
            };

            eventSource.onerror = () => {
                eventSource?.close();
            };
        } catch (e) {
            console.warn("EventSource could not be initialized:", e);
        }

        return () => {
            if (eventSource) {
                eventSource.close();
            }
        };
    }, [token, refetch]);

    const daysBack = chartRange === "7D" ? 7 : chartRange === "30D" ? 30 : 90;
    const from = useMemo(() => {
        const d = new Date();
        d.setDate(d.getDate() - daysBack);
        return d.toISOString().split("T")[0];
    }, [daysBack]);
    const to = useMemo(() => new Date().toISOString().split("T")[0], []);

    const { data: salesData, isLoading: isSalesLoading } = useQuery({
        queryKey: ["analytics", "sales", from, to, "day"],
        queryFn: () =>
            apiClient
                .get("/api/v1/analytics/sales", {
                    params: { from, to, groupBy: "day" },
                    headers: { "x-suppress-upgrade-modal": "true" },
                })
                .then((r) => r.data)
                .catch(() => null),
        retry: false,
    });

    const { data: lowStockData } = useQuery({
        queryKey: ["inventory", "low-stock"],
        queryFn: () =>
            apiClient
                .get("/api/v1/inventory/low-stock")
                .then((r) => r.data?.data || r.data)
                .catch(() => null),
        retry: false,
    });

    const d: Partial<DashboardData> = dashboard?.data ?? dashboard ?? {};
    const todayRevenue = d?.today?.revenue ?? 0;
    const todayOrders = d?.today?.orders ?? 0;
    const monthRevenue = d?.thisMonth?.revenue ?? 0;
    const monthOrders = d?.thisMonth?.orders ?? 0;
    const outData = d?.collections ?? { totalOutstanding: 0, totalCredit: 0 };
    const outstanding = outData.totalOutstanding;
    const credit = outData.totalCredit;
    const lowStock = d?.inventory?.lowStockCount ?? 0;

    const topProducts = d?.topProducts ?? [];
    const topCustomers = d?.topCustomers ?? [];
    const recentOrders: {
        id: string;
        orderNumber: string;
        netAmount: number;
        status: string;
        createdAt: string;
        customer: { name: string } | null;
        source?: string;
    }[] = d?.recentOrders ?? [];

    const chartData = useMemo(() => {
        const raw = salesData?.data?.data ?? salesData?.data ?? salesData ?? [];
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
        if (list.length > 0) {
            return list.map((item: { label?: string; date?: string; revenue: number; orders: number }) => {
                const rawLabel = String(item.label ?? item.date ?? "");
                return {
                    day: rawLabel.includes("-") ? rawLabel.split("-").slice(1).join("/") : rawLabel,
                    revenue: Number(item.revenue) || 0,
                    orders: Number(item.orders) || 0,
                };
            });
        }
        return [];
    }, [salesData]);

    const alerts = useMemo(() => {
        const items: {
            type: string;
            message: string;
            action: string;
            color: string;
            href?: string;
            secondaryAction?: { label: string; href: string; icon: LucideIcon };
        }[] = [];
        if (lowStock > 0)
            items.push({
                type: "stockout",
                message: `${lowStock} ${t("products_below_reorder")}`,
                action: t("view"),
                color: "var(--red)",
                href: "/inventory",
                secondaryAction: { label: "Create PO", href: "/purchase-orders/new", icon: Plus },
            });
        if (outstanding > 0)
            items.push({
                type: "overdue",
                message: `${formatINR(outstanding)} ${t("total_outstanding_from_customers")}`,
                action: t("collect"),
                color: "var(--warning)",
                href: "/customers",
            });
        recentOrders.slice(0, 3).forEach((o) => {
            items.push({
                type: "order",
                message: `${o.orderNumber} — ${formatINR(o.netAmount)} from ${o.customer?.name ?? t("unknown")}`,
                action: t("view"),
                color: "var(--gold)",
                href: `/orders/${o.id}`,
            });
        });
        if (items.length === 0)
            items.push({
                type: "info",
                message: t("no_alerts"),
                action: "",
                color: "var(--green-bright)",
            });
        return items;
    }, [lowStock, outstanding, recentOrders, t]);

    const sparkRevenue = useMemo(
        () => (chartData.length > 0 ? chartData.slice(-7).map((item: { revenue: number }) => item.revenue) : Array(7).fill(0)),
        [chartData]
    );
    const sparkOrders = useMemo(
        () => (chartData.length > 0 ? chartData.slice(-7).map((item: { orders: number }) => item.orders) : Array(7).fill(0)),
        [chartData]
    );
    const sparkOutstanding = useMemo(() => Array(7).fill(outstanding), [outstanding]);
    const sparkLowStock = useMemo(() => Array(7).fill(lowStock), [lowStock]);

    const daysElapsed = new Date().getDate();
    const revenueChange =
        monthRevenue > 0 && todayRevenue > 0
            ? Math.round((todayRevenue / (monthRevenue / daysElapsed)) * 100 - 100)
            : 0;
    const ordersChange =
        monthOrders > 0 && todayOrders > 0
            ? Math.round((todayOrders / (monthOrders / daysElapsed)) * 100 - 100)
            : 0;

    const portalOrders = recentOrders.filter((o) => o.source === "PORTAL");

    return (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 fill-mode-both">
            {/* Executive Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-zinc-50">
                        {user?.firstName ? `Welcome back, ${user.firstName}` : t("dashboard")}
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                        MTD revenue {formatINR(monthRevenue)} across {monthOrders} orders · {formatINR(outstanding)} market receivables
                    </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-nowrap">
                    <button
                        type="button"
                        onClick={() => refetch()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111214] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 transition whitespace-nowrap"
                        title={t("refresh")}
                    >
                        <RefreshCw size={13} className={isLoading ? "animate-spin" : ""} />
                        <span>{t("refresh")}</span>
                    </button>
                    <Link
                        href="/ai"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111214] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 transition whitespace-nowrap"
                    >
                        <Sparkles size={13} className="text-blue-600 dark:text-blue-400" />
                        <span>AI Copilot</span>
                    </Link>
                    <Link
                        href="/orders/new"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition whitespace-nowrap"
                    >
                        <Plus size={14} />
                        <span>{t("new_order")}</span>
                    </Link>
                </div>
            </div>

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KPICard
                    title={t("revenue")}
                    value={formatINR(todayRevenue)}
                    change={revenueChange}
                    changeLabel={t("vs_monthly_avg")}
                    icon={IndianRupee}
                    accentColor="#10B981"
                    sparkData={sparkRevenue}
                />
                <KPICard
                    title={t("orders")}
                    value={String(todayOrders)}
                    change={ordersChange}
                    changeLabel={t("today")}
                    icon={ShoppingCart}
                    accentColor="#3B82F6"
                    sparkData={sparkOrders}
                    actionNode={
                        <Link
                            href="/orders/new"
                            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                        >
                            <Plus size={14} /> New
                        </Link>
                    }
                />
                <KPICard
                    title={t("outstanding")}
                    value={formatINR(outstanding)}
                    change={0}
                    changeLabel={
                        credit > 0 ? (
                            <span className="text-emerald-500">+ {formatINR(credit)} credit</span>
                        ) : (
                            t("total_due")
                        )
                    }
                    icon={AlertTriangle}
                    accentColor="#EF4444"
                    sparkData={sparkOutstanding}
                    actionNode={
                        <Link
                            href="/customers"
                            className="text-xs text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 flex items-center gap-1 uppercase tracking-wider font-semibold"
                        >
                            <ArrowRight size={13} /> View
                        </Link>
                    }
                >
                    <div className="flex flex-wrap items-center justify-between text-xs w-full gap-y-2">
                        <div className="flex items-center gap-1.5">
                            <div className="w-2 h-2 rounded-full bg-blue-500" />
                            <span className="text-slate-500 dark:text-zinc-400">Current:</span>
                            <span className="font-mono font-semibold text-slate-800 dark:text-zinc-200">
                                {formatINR(outstanding)}
                            </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                            <div className="w-2 h-2 rounded-full bg-amber-500" />
                            <span className="text-slate-500 dark:text-zinc-400">Overdue:</span>
                            <span className="font-mono font-semibold text-slate-800 dark:text-zinc-200">₹0.00</span>
                        </div>
                    </div>
                </KPICard>
                <Link href="/inventory">
                    <KPICard
                        title={t("low_stock")}
                        value={String(lowStock)}
                        change={0}
                        changeLabel={t("products_below_min")}
                        icon={Package}
                        accentColor="#F59E0B"
                        sparkData={sparkLowStock}
                    />
                </Link>
            </div>

            {/* Low Stock Alert Box */}
            {(lowStockData?.count ?? 0) > 0 && (
                <div className="bg-white dark:bg-[#111214] border border-rose-200 dark:border-rose-500/25 rounded-xl p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
                        <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-rose-500" />
                            <h3 className="font-semibold text-sm text-slate-900 dark:text-zinc-100">Low Stock Alert</h3>
                            <span className="text-[11px] px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 font-semibold font-mono tabular-nums border border-rose-200/80 dark:border-rose-500/20">
                                {lowStockData.count} {lowStockData.count === 1 ? "SKU" : "SKUs"}
                            </span>
                        </div>
                        <div className="flex items-center gap-2.5">
                            <Link
                                href="/purchase-orders/new?reorder=low-stock"
                                className="text-xs bg-blue-600 hover:bg-blue-500 text-white px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition font-semibold whitespace-nowrap"
                            >
                                <Plus size={13} /> 1-Click Reorder PO
                            </Link>
                            <Link
                                href="/inventory?lowStock=true"
                                className="text-xs text-rose-600 dark:text-rose-400 hover:underline flex items-center gap-1 transition font-medium whitespace-nowrap"
                            >
                                View all <ArrowRight size={12} />
                            </Link>
                        </div>
                    </div>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                        {(lowStockData.items || [])
                            .slice(0, 5)
                            .map(
                                (item: {
                                    productId: string;
                                    name: string;
                                    sku: string;
                                    currentStock: number;
                                    minStockLevel: number;
                                    unit: string;
                                }) => (
                                    <div
                                        key={item.productId}
                                        className="flex items-center justify-between p-2.5 bg-slate-50/80 dark:bg-zinc-900/60 rounded-lg border border-slate-200/80 dark:border-zinc-800"
                                    >
                                        <div className="min-w-0 flex-1 mr-2">
                                            <p className="text-xs font-medium text-slate-900 dark:text-zinc-100 truncate">{item.name}</p>
                                            <p className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono">
                                                {item.sku}
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                                                {item.currentStock}
                                                <span className="font-normal text-slate-400 dark:text-zinc-500">
                                                    /{item.minStockLevel}
                                                </span>
                                            </p>
                                            <p className="text-[10px] text-slate-500 dark:text-zinc-400">{item.unit}</p>
                                        </div>
                                    </div>
                                )
                            )}
                    </div>
                </div>
            )}

            {/* Core Analytics Row: Bklit Multi-Stream Sales Chart + Credit Risk Dial */}
            <div className="grid lg:grid-cols-4 gap-4">
                <div className="lg:col-span-3">
                    <SalesChart
                        chartData={chartData}
                        chartRange={chartRange}
                        onRangeChange={setChartRange}
                        isLoading={isLoading || isSalesLoading}
                        t={t}
                    />
                </div>
                <div className="lg:col-span-1">
                    <CreditRiskDial
                        score={d?.creditRisk?.score ?? 100}
                        totalOutstanding={outstanding}
                        totalCreditLimit={d?.creditRisk?.totalCreditLimit ?? 0}
                        highRiskCount={d?.creditRisk?.highRiskCount ?? 0}
                        avgDsoDays={d?.creditRisk?.avgDsoDays ?? 0}
                    />
                </div>
            </div>

            {/* Pipeline Row: Conversion Funnel */}
            <ConversionFunnel
                totalVisits={d?.funnel?.totalVisits ?? 0}
                totalVisitsAmount={d?.funnel?.totalVisitsAmount ?? 0}
                totalOrders={d?.funnel?.totalOrders ?? 0}
                totalOrdersAmount={d?.funnel?.totalOrdersAmount ?? 0}
                totalDispatched={d?.funnel?.totalDispatched ?? 0}
                totalDispatchedAmount={d?.funnel?.totalDispatchedAmount ?? 0}
                totalReconciled={d?.funnel?.totalReconciled ?? 0}
                totalReconciledAmount={d?.funnel?.totalReconciledAmount ?? 0}
                avgAiTranscriptionTime={d?.funnel?.avgAiTranscriptionTime ?? 0}
                upiInstantCaptureRate={d?.funnel?.upiInstantCaptureRate}
            />

            {/* Alerts Feed + Portal Orders */}
            <div className="grid lg:grid-cols-5 gap-4">
                <div className="lg:col-span-3">
                    <AlertsFeed alerts={alerts} t={t} />
                </div>
                <div className="lg:col-span-2">
                    {portalOrders.length > 0 ? (
                        <div className="bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 rounded-xl p-5 h-full flex flex-col justify-between">
                            <div>
                                <div className="flex items-center justify-between mb-4">
                                    <div className="flex items-center gap-2">
                                        <div className="w-2 h-2 rounded-full bg-indigo-500" />
                                        <h3 className="font-semibold text-sm text-slate-900 dark:text-zinc-100">{t("portal_orders")}</h3>
                                        <span className="text-[11px] px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold font-mono tabular-nums border border-indigo-200/80 dark:border-indigo-500/25">
                                            {portalOrders.length}
                                        </span>
                                    </div>
                                    <Link
                                        href="/orders?source=PORTAL"
                                        className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 transition font-medium"
                                    >
                                        {t("view_all")} <ArrowRight size={12} />
                                    </Link>
                                </div>
                                <div className="space-y-2">
                                    {portalOrders.slice(0, 4).map((o) => (
                                        <Link key={o.id} href={`/orders/${o.id}`} className="block">
                                            <div className="flex items-center justify-between p-3 rounded-lg bg-slate-50/70 dark:bg-zinc-900/60 border border-slate-200/70 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 transition">
                                                <div className="flex-1 min-w-0 pr-2">
                                                    <p className="text-sm font-medium text-slate-900 dark:text-zinc-100 truncate">
                                                        {o.customer?.name ?? "Unknown"} —{" "}
                                                        <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400 font-semibold">
                                                            {formatINR(o.netAmount)}
                                                        </span>
                                                    </p>
                                                    <p className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums mt-0.5">
                                                        {o.orderNumber} ·{" "}
                                                        {formatDistanceToNow(new Date(o.createdAt), {
                                                            addSuffix: true,
                                                        })}
                                                    </p>
                                                </div>
                                                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 shrink-0">
                                                    {o.status}
                                                </span>
                                            </div>
                                        </Link>
                                    ))}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 rounded-xl p-5 h-full flex flex-col justify-between">
                            <div>
                                <div className="flex items-center gap-2 mb-2.5">
                                    <QrCode size={16} className="text-blue-600 dark:text-blue-400" />
                                    <h3 className="font-semibold text-sm text-slate-900 dark:text-zinc-100">Dynamic UPI Reconciliation</h3>
                                </div>
                                <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
                                    Invoices dispatched via WhatsApp embed NPCI deep-link QR codes so collections reconcile directly against customer ledgers and Tally vouchers.
                                </p>
                            </div>
                            <div className="mt-4 pt-3 border-t border-slate-200/80 dark:border-zinc-800 flex items-center justify-between">
                                <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-zinc-400">
                                    {formatINR(outstanding)} open receivables
                                </span>
                                <Link
                                    href="/invoices"
                                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-medium flex items-center gap-1"
                                >
                                    Open Invoices <ArrowRight size={12} />
                                </Link>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Top Products + Customers */}
            <TopLists topProducts={topProducts} topCustomers={topCustomers} t={t} />
        </div>
    );
}
