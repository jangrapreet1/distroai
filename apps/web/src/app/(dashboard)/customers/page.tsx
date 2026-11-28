"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Search, Download, FileSpreadsheet, Users, Building2, Store, Wallet } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { CustomerRecord } from "@distroai/types";
import { useCustomers } from "@/hooks/api-hooks";
import { formatINR, exportToCSV } from "@/lib/utils";
import { AddCustomerModal } from "@/components/AddCustomerModal";
import { EditCustomerModal } from "@/components/modals/EditCustomerModal";
import { UniversalImportModal } from "@/components/modals/UniversalImportModal";
import { useLanguage } from "@/contexts/LanguageContext";

const TABS = ["All", "GOLD", "SILVER", "BRONZE", "High Risk", "Dormant"] as const;

type CustomerRow = CustomerRecord & Record<string, unknown>;

function ScoreRing({ score, size = 30 }: { score: number; size?: number }) {
    const color =
        score >= 80
            ? "#10B981"
            : score >= 60
              ? "#3B82F6"
              : score >= 40
                ? "#F59E0B"
                : "#EF4444";
    const r = size / 2 - 2.5;
    const circ = 2 * Math.PI * r;
    const offset = circ - (Math.max(0, Math.min(100, score)) / 100) * circ;

    return (
        <div className="relative inline-flex items-center justify-center">
            <svg width={size} height={size} className="-rotate-90">
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    className="stroke-slate-200 dark:stroke-zinc-800"
                    strokeWidth={2.5}
                />
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.5}
                    strokeDasharray={circ}
                    strokeDashoffset={offset}
                    strokeLinecap="round"
                />
            </svg>
            <span
                className="absolute inset-0 flex items-center justify-center text-[9px] font-semibold font-mono tabular-nums"
                style={{ color }}
            >
                {score}
            </span>
        </div>
    );
}

export default function CustomersPage() {
    const queryClient = useQueryClient();
    const [tab, setTab] = useState<(typeof TABS)[number]>("All");
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [showAdd, setShowAdd] = useState(false);
    const [showImport, setShowImport] = useState(false);
    const [editingCustomer, setEditingCustomer] = useState<CustomerRow | null>(null);
    const { t } = useLanguage();

    const TAB_LABELS: Record<string, string> = {
        All: t("all"),
        GOLD: t("gold"),
        SILVER: t("silver"),
        BRONZE: t("bronze"),
        "High Risk": t("high_risk"),
        Dormant: t("dormant"),
    };

    const filters = { search: search || undefined, page, limit: 100 };
    const { data, isLoading } = useCustomers(filters);
    const rawCustomers = data?.data?.data ?? data?.data ?? data?.items ?? data?.customers ?? [];
    const customers: CustomerRow[] = Array.isArray(rawCustomers) ? (rawCustomers as CustomerRow[]) : [];
    const meta = data?.data?.meta ?? data?.meta ?? { total: data?.total ?? customers.length };
    const totalCount = Number(meta.total || customers.length);

    const displayCustomers = customers.filter((c) => {
        if (tab === "All") return true;
        const score = Number(c.paymentScore ?? 100);
        if (tab === "GOLD") return score >= 90;
        if (tab === "SILVER") return score >= 70 && score < 90;
        if (tab === "BRONZE") return score >= 50 && score < 70;
        if (tab === "High Risk") return score < 50 && score > 0;
        if (tab === "Dormant") return score === 0 || Number(c.outstandingAmount ?? 0) === 0;
        return true;
    });

    const totalReceivables = customers.reduce((sum, c) => sum + Math.max(0, Number(c.outstandingAmount ?? 0)), 0);
    const retailerCount = customers.filter((c) => c.type === "RETAILER").length;
    const wholesalerCount = customers.filter((c) => c.type === "WHOLESALER").length;

    const kpis = [
        { label: t("total_label"), value: String(totalCount), icon: Users, accent: "text-blue-600 dark:text-blue-400" },
        { label: "Open Receivables", value: formatINR(totalReceivables), icon: Wallet, accent: "text-amber-600 dark:text-amber-400" },
        { label: t("retailers"), value: String(retailerCount), icon: Store, accent: "text-emerald-600 dark:text-emerald-400" },
        { label: t("wholesalers"), value: String(wholesalerCount), icon: Building2, accent: "text-indigo-600 dark:text-indigo-400" },
    ];

    return (
        <div className="space-y-5">
            {/* Header */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div>
                    <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-zinc-50">
                        {t("customers")}
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                        Retailer credit tiers, payment scores, and live khata balances
                    </p>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar w-full sm:w-auto pb-1 sm:pb-0 flex-nowrap shrink-0">
                    <button
                        type="button"
                        onClick={() => setShowImport(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111214] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 transition font-medium whitespace-nowrap"
                    >
                        <FileSpreadsheet size={14} className="text-blue-600 dark:text-blue-400" /> Import
                    </button>
                    <button
                        type="button"
                        onClick={() => exportToCSV("customers", customers)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111214] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 transition font-medium whitespace-nowrap"
                    >
                        <Download size={14} /> Export CSV
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowAdd(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition whitespace-nowrap"
                    >
                        <Plus size={15} /> {t("add_customer")}
                    </button>
                </div>
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {kpis.map((s) => (
                    <div
                        key={s.label}
                        className="bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 rounded-xl p-4"
                    >
                        <div className="flex items-center justify-between mb-1.5">
                            <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">{s.label}</span>
                            <s.icon size={15} className={s.accent} />
                        </div>
                        <p className="text-lg sm:text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-zinc-50">
                            {s.value}
                        </p>
                    </div>
                ))}
            </div>

            {/* Filter Bar + Search */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="inline-flex bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 rounded-lg p-1 overflow-x-auto no-scrollbar flex-nowrap">
                    {TABS.map((tabKey) => (
                        <button
                            key={tabKey}
                            type="button"
                            onClick={() => {
                                setTab(tabKey);
                                setPage(1);
                            }}
                            className={`px-3 py-1 text-xs rounded-md transition whitespace-nowrap shrink-0 font-medium ${
                                tab === tabKey
                                    ? "bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                            }`}
                        >
                            {TAB_LABELS[tabKey] ?? tabKey}
                        </button>
                    ))}
                </div>

                <div className="relative flex-1 max-w-full sm:max-w-xs">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
                    <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={t("search_customers")}
                        className="w-full pl-9 pr-4 py-1.5 text-xs sm:text-sm rounded-lg bg-white dark:bg-[#111214] border border-slate-200 dark:border-zinc-800 text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none transition"
                    />
                </div>
            </div>

            {/* Mobile Cards (< md) */}
            <div className="block md:hidden space-y-2.5">
                {isLoading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                        <div
                            key={i}
                            className="p-4 rounded-xl bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 animate-pulse h-24"
                        />
                    ))
                ) : displayCustomers.length === 0 ? (
                    <div className="p-8 text-center text-slate-500 dark:text-zinc-400 bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 rounded-xl">
                        <Search size={28} className="mx-auto mb-2 opacity-30" />
                        <p className="font-medium text-sm">{t("no_customers_found")}</p>
                    </div>
                ) : (
                    displayCustomers.map((c) => {
                        const outstanding = Number(c.outstandingAmount ?? 0);
                        const isCredit = outstanding < 0;
                        return (
                            <div
                                key={c.id}
                                className="p-3.5 rounded-xl bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 space-y-2.5"
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                        <Link
                                            href={`/customers/${c.id}`}
                                            className="font-semibold text-sm text-blue-600 dark:text-blue-400 hover:underline truncate block"
                                        >
                                            {c.name}
                                        </Link>
                                        <p className="text-xs text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                                            {c.city ?? "—"} · {c.type ?? "RETAILER"}
                                        </p>
                                    </div>
                                    <ScoreRing score={Number(c.paymentScore ?? 50)} size={28} />
                                </div>

                                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-zinc-800 text-xs">
                                    <div>
                                        <span className="text-[10px] text-slate-400 dark:text-zinc-500 block">Outstanding</span>
                                        {isCredit ? (
                                            <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 text-sm">
                                                {formatINR(Math.abs(outstanding))} <span className="text-[10px]">Cr</span>
                                            </span>
                                        ) : (
                                            <span
                                                className={`font-mono tabular-nums font-semibold text-sm ${
                                                    outstanding > 0
                                                        ? "text-amber-600 dark:text-amber-400"
                                                        : "text-slate-600 dark:text-zinc-400"
                                                }`}
                                            >
                                                {formatINR(outstanding)}{" "}
                                                <span className="text-[10px]">{outstanding > 0 ? "Dr" : "Nil"}</span>
                                            </span>
                                        )}
                                    </div>

                                    <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => setEditingCustomer(c)}
                                            className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 text-xs font-medium"
                                        >
                                            {t("edit") === "edit" ? "Edit" : t("edit")}
                                        </button>
                                        {Boolean(c.phone) && (
                                            <a
                                                href={`https://wa.me/${String(c.phone).replace(/[^0-9]/g, "")}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-400 text-xs font-medium"
                                            >
                                                WA
                                            </a>
                                        )}
                                        <Link
                                            href={`/customers/${c.id}`}
                                            className="px-2.5 py-1 rounded-md bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20 text-blue-700 dark:text-blue-400 text-xs font-semibold"
                                        >
                                            Ledger →
                                        </Link>
                                    </div>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>

            {/* Desktop Table (md+) */}
            <div className="hidden md:block bg-white dark:bg-[#111214] border border-slate-200/80 dark:border-zinc-800 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                        <thead>
                            <tr className="border-b border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-950/40 text-slate-500 dark:text-zinc-400 text-[11px] font-semibold uppercase tracking-wider">
                                <th className="text-left py-3 px-4">{t("name")}</th>
                                <th className="text-left py-3 px-4">{t("city")}</th>
                                <th className="text-left py-3 px-4">{t("phone")}</th>
                                <th className="text-right py-3 px-4">{t("outstanding")}</th>
                                <th className="text-center py-3 px-4">{t("score")}</th>
                                <th className="text-right py-3 px-4">{t("actions")}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                            {isLoading ? (
                                Array.from({ length: 5 }).map((_, i) => (
                                    <tr key={i}>
                                        <td colSpan={6} className="p-3.5">
                                            <div className="h-5 bg-slate-100 dark:bg-zinc-800/60 rounded animate-pulse" />
                                        </td>
                                    </tr>
                                ))
                            ) : displayCustomers.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="p-12 text-center text-slate-500 dark:text-zinc-400">
                                        <Search size={32} className="mx-auto mb-2.5 opacity-25" />
                                        <p className="font-medium text-sm">{t("no_customers_found")}</p>
                                        <p className="text-xs mt-1">{t("try_adjusting")}</p>
                                    </td>
                                </tr>
                            ) : (
                                displayCustomers.map((c) => {
                                    const outstanding = Number(c.outstandingAmount ?? 0);
                                    const creditLimit = Number(c.creditLimit ?? 0);
                                    return (
                                        <tr
                                            key={c.id}
                                            className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/50 transition-colors"
                                        >
                                            <td className="py-3 px-4">
                                                <Link
                                                    href={`/customers/${c.id}`}
                                                    className="font-medium text-blue-600 dark:text-blue-400 hover:underline block"
                                                >
                                                    {c.name}
                                                </Link>
                                                <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                                                    {c.type ?? "RETAILER"}
                                                    {creditLimit > 0 ? ` · Limit ${formatINR(creditLimit)}` : ""}
                                                </span>
                                            </td>
                                            <td className="py-3 px-4 text-slate-600 dark:text-zinc-300">
                                                {c.city ?? "—"}
                                            </td>
                                            <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 dark:text-zinc-400">
                                                {c.phone ?? "—"}
                                            </td>
                                            <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                                                {outstanding < 0 ? (
                                                    <span className="text-emerald-600 dark:text-emerald-400">
                                                        {formatINR(Math.abs(outstanding))} Cr
                                                    </span>
                                                ) : (
                                                    <span
                                                        className={
                                                            outstanding > 0
                                                                ? "text-amber-600 dark:text-amber-400"
                                                                : "text-slate-500 dark:text-zinc-400"
                                                        }
                                                    >
                                                        {formatINR(outstanding)}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="py-3 px-4 text-center">
                                                <ScoreRing score={Number(c.paymentScore ?? 50)} />
                                            </td>
                                            <td className="py-3 px-4 text-right">
                                                <div className="inline-flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => setEditingCustomer(c)}
                                                        className="text-[11px] px-2 py-0.5 rounded-md border border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition font-medium"
                                                    >
                                                        {t("edit") === "edit" ? "Edit" : t("edit")}
                                                    </button>
                                                    <Link
                                                        href={`/customers/${c.id}`}
                                                        className="text-[11px] px-2 py-0.5 rounded-md border border-slate-200 dark:border-zinc-800 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition font-medium"
                                                    >
                                                        {t("view")}
                                                    </Link>
                                                    {Boolean(c.phone) && (
                                                        <a
                                                            href={`https://wa.me/${String(c.phone).replace(/[^0-9]/g, "")}`}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="text-[11px] px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 transition font-medium"
                                                        >
                                                            {t("whatsapp")}
                                                        </a>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            <AddCustomerModal open={showAdd} onClose={() => setShowAdd(false)} />
            {editingCustomer && (
                <EditCustomerModal
                    open={Boolean(editingCustomer)}
                    onClose={() => setEditingCustomer(null)}
                    customer={editingCustomer}
                />
            )}
            <UniversalImportModal
                isOpen={showImport}
                onClose={() => setShowImport(false)}
                onSuccess={() => {
                    queryClient.invalidateQueries({ queryKey: ["customers"] });
                }}
                type="customers"
            />
        </div>
    );
}
