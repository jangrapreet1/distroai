"use client";

import { useState, useMemo } from "react";
import { useParams, useRouter } from "next/navigation";
import { usePurchaseOrder, useReceivePurchaseOrder } from "@/hooks/api-hooks";
import { ArrowLeft, CheckCircle2, ChevronDown, Package, Plus, Truck, Send, Printer } from "lucide-react";
import Link from "next/link";
import { formatDate, formatINR, getPendingQty } from "@/lib/utils";
import { toast } from "react-hot-toast";

const statusClass: Record<string, string> = {
    DRAFT: "badge-draft",
    SENT: "badge-sent",
    ACKNOWLEDGED: "badge-partial",
    PARTIALLY_DELIVERED: "badge-partial",
    RECEIVED: "badge-delivered",
    COMPLETED: "badge-delivered",
    CANCELLED: "badge-cancelled"
};


export default function PurchaseOrderDetailPage() {
    const params = useParams();
    const router = useRouter();
    const poId = params.id as string;

    const { data: po, isLoading } = usePurchaseOrder(poId);
    const receivePo = useReceivePurchaseOrder();

    const [receiving, setReceiving] = useState(false);
    const [receiveData, setReceiveData] = useState<Record<string, { qty: number, batchNumber: string, expiryDate: string }>>({});

    if (isLoading) return <div className="p-12 flex justify-center"><div className="w-8 h-8 rounded-full border-4 border-[var(--gold)] border-t-transparent animate-spin"></div></div>;
    if (!po) return <div className="p-12 text-center text-[var(--text-muted)]">Purchase Order not found.</div>;

    const handleReceiveToggle = () => {
        if (!receiving) {
            // Initialize with remaining quantities
            const initial: typeof receiveData = {};
            (po.items ?? []).forEach((item: any) => {
                const remaining = getPendingQty(item);
                if (remaining > 0) {
                    initial[item.id] = { qty: remaining, batchNumber: "", expiryDate: "" };
                }
            });
            setReceiveData(initial);
        }
        setReceiving(!receiving);
    };

    const handleReceiveSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        const items = Object.entries(receiveData)
            .filter(([_, data]) => data.qty > 0)
            .map(([poItemId, data]) => ({
                poItemId,
                receivedQty: data.qty,
                batchNumber: data.batchNumber || undefined,
                expiryDate: data.expiryDate || undefined
            }));

        if (items.length === 0) return toast.error("No quantities specified to receive");

        receivePo.mutate({ id: po.id, data: { items } }, {
            onSuccess: () => {
                setReceiving(false);
            }
        });
    };

    const allReceived = (po.items ?? []).every((i: any) => getPendingQty(i) <= 0);

    const supplierPhone = po.supplier?.phone;
    const itemsSummary = (po.items ?? [])
        .map((it: any, idx: number) => `${idx + 1}. ${it.product?.name || it.productName || "Item"} — ${it.orderedQty ?? it.quantity ?? 0} ${it.product?.unit || it.unit || "pcs"} @ ₹${Number(it.price || 0).toLocaleString("en-IN")}`)
        .join("\n");

    const poMessage = encodeURIComponent(
`*PURCHASE ORDER: ${po.poNumber}*
Supplier: ${po.supplier?.name || "Supplier"}
Date: ${formatDate(po.createdAt)}
${po.expectedDate ? `Expected Delivery: ${formatDate(po.expectedDate)}\n` : ""}*Ordered Items:*
${itemsSummary}

*Total Estimated Value:* ₹${Number(po.totalAmount).toLocaleString("en-IN")}
${po.notes ? `\nNotes: ${po.notes}` : ""}

Please confirm receipt and dispatch schedule.`
    );

    const waUrl = supplierPhone
        ? `https://wa.me/91${supplierPhone.replace(/\D/g, "")}?text=${poMessage}`
        : `https://wa.me/?text=${poMessage}`;

    return (
        <div className="max-w-5xl mx-auto pb-12">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                <div className="flex items-center gap-3">
                    <Link href="/purchase-orders" className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition">
                        <ArrowLeft size={20} />
                    </Link>
                    <div className="flex items-center gap-3">
                        <h1 className="text-2xl font-bold text-[var(--text-primary)]" style={{ fontFamily: "var(--font-playfair)" }}>PO {po.poNumber}</h1>
                        <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${statusClass[po.status] ?? "badge-draft"}`}>
                            {po.status}
                        </span>
                    </div>
                </div>

                <div className="flex items-center gap-2 ml-auto">
                    <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[var(--radius-md)] bg-[#25D366]/15 border border-[#25D366]/40 text-[#25D366] hover:bg-[#25D366]/25 transition"
                        title="Share Purchase Order details with supplier on WhatsApp"
                    >
                        <Send size={13} />
                        <span className="hidden sm:inline">WhatsApp Supplier</span>
                        <span className="sm:hidden inline">WA</span>
                    </a>
                    <button
                        type="button"
                        onClick={() => window.print()}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition cursor-pointer"
                        title="Print Purchase Order"
                    >
                        <Printer size={13} />
                        <span className="hidden sm:inline">Print</span>
                    </button>
                    {!allReceived && po.status !== "CANCELLED" && (
                        <button
                            type="button"
                            onClick={handleReceiveToggle}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-[var(--radius-md)] transition flex items-center gap-1.5 cursor-pointer ${
                                receiving
                                    ? "bg-[var(--border)] text-[var(--text-primary)]"
                                    : "bg-[var(--gold)] text-[var(--bg-primary)] hover:opacity-90"
                            }`}
                        >
                            <Package size={13} />
                            {receiving ? "Cancel" : "Receive Stock"}
                        </button>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

                {/* Left Column: Details & Items */}
                <div className="lg:col-span-2 space-y-6">
                    {/* General Details */}
                    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-lg)] p-6">
                        <h2 className="font-semibold text-[var(--text-primary)] mb-4">Order Details</h2>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            <div>
                                <p className="text-xs text-[var(--text-muted)] mb-1">Date</p>
                                <p className="text-sm font-medium">{formatDate(po.createdAt)}</p>
                            </div>
                            <div>
                                <p className="text-xs text-[var(--text-muted)] mb-1">Expected Delivery</p>
                                <p className="text-sm font-medium">{po.expectedDate ? formatDate(po.expectedDate) : "—"}</p>
                            </div>
                            <div className="md:col-span-2">
                                <p className="text-xs text-[var(--text-muted)] mb-1">Supplier</p>
                                <p className="text-sm font-medium">{po.supplier?.name}</p>
                            </div>
                        </div>
                        {po.notes && (
                            <div className="mt-4 pt-4 border-t border-[var(--border)]">
                                <p className="text-xs text-[var(--text-muted)] mb-1">Notes</p>
                                <p className="text-sm">{po.notes}</p>
                            </div>
                        )}
                    </div>

                    {/* Items List */}
                    <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-lg)] overflow-hidden">
                        <div className="p-6 border-b border-[var(--border)] flex justify-between items-center">
                            <h2 className="font-semibold text-[var(--text-primary)]">Ordered Items</h2>
                            {!allReceived && po.status !== "CANCELLED" && (
                                <button
                                    onClick={handleReceiveToggle}
                                    className="text-sm font-medium text-[var(--gold)] hover:text-[var(--gold-light)] flex items-center gap-1.5 transition"
                                >
                                    <Package size={16} /> {receiving ? "Cancel Receiving" : "Receive Stock"}
                                </button>
                            )}
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="bg-[var(--bg-secondary)] border-b border-[var(--border)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
                                        <th className="text-left p-4">Product</th>
                                        <th className="text-right p-4">Price</th>
                                        <th className="text-center p-4">Ordered</th>
                                        <th className="text-center p-4">Received</th>
                                        <th className="text-center p-4">Pending</th>
                                        <th className="text-right p-4">Total</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {(po.items ?? []).map((item: any) => {
                                        const p = item.product ?? {};
                                        const productName = p.name || item.productName || "Item";
                                        const productSku = p.sku || item.sku || "";
                                        const unitLabel = p.unit || item.unit || "Pcs";
                                        const hasSecondary = Boolean(p.secondaryUnit && p.conversionFactor);
                                        const orderedQty = item.orderedQty ?? item.quantity ?? 0;
                                        const received = item.deliveredQty ?? item.receivedQty ?? 0;
                                        const pending = getPendingQty(item);
                                        const itemTotal = item.totalAmount ?? item.total ?? (Number(item.price || 0) * orderedQty);

                                        return (
                                            <tr key={item.id} className="border-b border-[var(--border)]">
                                                <td className="p-4">
                                                    <p className="font-medium">{productName}</p>
                                                    <p className="text-xs text-[var(--text-muted)]">
                                                        {productSku ? `SKU: ${productSku}` : ""} {hasSecondary && `${productSku ? "| " : ""}1 ${unitLabel} = ${p.conversionFactor} ${p.secondaryUnit}`}
                                                    </p>
                                                </td>
                                                <td className="p-4 text-right">
                                                    <div>{formatINR(item.price)}<span className="text-xs text-[var(--text-muted)]">/{unitLabel}</span></div>
                                                    {hasSecondary && <div className="text-xs text-[var(--text-muted)]">{formatINR(item.price / p.conversionFactor)}/{p.secondaryUnit}</div>}
                                                </td>
                                                <td className="p-4 text-center font-bold text-[var(--text-primary)]">
                                                    <div>{orderedQty} <span className="font-normal text-xs">{unitLabel}</span></div>
                                                    {hasSecondary && <div className="text-xs font-normal text-[var(--text-muted)]">{(orderedQty * p.conversionFactor).toFixed(2)} {p.secondaryUnit}</div>}
                                                </td>
                                                <td className="p-4 text-center">
                                                    <div className={`font-bold ${received >= orderedQty ? "text-[var(--green-bright)]" : received > 0 ? "text-[var(--orange)]" : "text-[var(--text-muted)]"}`}>
                                                        {received} <span className="font-normal text-xs">{unitLabel}</span>
                                                    </div>
                                                    {hasSecondary && <div className="text-xs font-normal text-[var(--text-muted)]">{(received * p.conversionFactor).toFixed(2)} {p.secondaryUnit}</div>}
                                                </td>
                                                <td className="p-4 text-center">
                                                    {receiving && pending > 0 ? (
                                                        <div className="inline-flex flex-col items-center">
                                                            <input
                                                                type="number"
                                                                min="0"
                                                                max={pending}
                                                                value={receiveData[item.id]?.qty ?? 0}
                                                                onChange={(e) => setReceiveData({
                                                                    ...receiveData,
                                                                    [item.id]: {
                                                                        ...(receiveData[item.id] || { batchNumber: "", expiryDate: "" }),
                                                                        qty: Math.max(0, Math.min(pending, Number(e.target.value)))
                                                                    }
                                                                })}
                                                                className="w-20 px-2 py-1 text-center font-bold text-sm rounded bg-[var(--bg-primary)] border border-[var(--gold)] text-[var(--gold)] focus:outline-none focus:ring-1 focus:ring-[var(--gold)] font-mono"
                                                            />
                                                            <span className="text-[10px] text-[var(--text-muted)] mt-0.5">of {pending} {unitLabel}</span>
                                                        </div>
                                                    ) : (
                                                        <div className={`font-bold font-mono ${pending > 0 ? "text-[var(--orange)]" : "text-[var(--text-muted)]"}`}>
                                                            {pending} <span className="font-normal text-xs">{unitLabel}</span>
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="p-4 text-right font-mono font-medium">{formatINR(itemTotal)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <div className="bg-[var(--bg-secondary)] p-4 text-right">
                            <span className="text-[var(--text-muted)] text-sm mr-4">Items Total:</span>
                            <span className="text-lg font-bold text-[var(--gold)] font-mono">{formatINR(po.totalAmount)}</span>
                        </div>
                    </div>

                    {/* Additional Costs (Linked Expenses) */}
                    {(() => {
                        const expenses: any[] = po.expenses ?? [];
                        const expensesTotal = expenses.reduce((s: number, e: any) => s + (e.amount ?? 0) + (e.taxAmount ?? 0), 0);
                        const landedCost = po.totalAmount + expensesTotal;

                        return (
                            <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-lg)] overflow-hidden">
                                <div className="p-5 border-b border-[var(--border)] flex items-center justify-between">
                                    <h2 className="font-semibold text-[var(--text-primary)] flex items-center gap-2">
                                        <Truck size={16} className="text-purple-400" /> Additional Costs
                                    </h2>
                                    <Link
                                        href={`/expenses?addForPO=${po.id}`}
                                        className="text-sm font-medium text-[var(--gold)] hover:text-[var(--gold-light)] flex items-center gap-1 transition"
                                    >
                                        <Plus size={14} /> Add Cost
                                    </Link>
                                </div>

                                {expenses.length === 0 ? (
                                    <div className="p-6 text-center text-sm text-[var(--text-muted)]">
                                        No additional costs recorded. Add freight, delivery charges, or loading fees.
                                    </div>
                                ) : (
                                    <div className="divide-y divide-[var(--border)]">
                                        {expenses.map((exp: any) => (
                                            <div key={exp.id} className="px-5 py-3 flex items-center justify-between text-sm">
                                                <div>
                                                    <p className="font-medium">{exp.vendorName}</p>
                                                    <p className="text-xs text-[var(--text-muted)]">
                                                        {exp.category || "OTHER"} • {exp.paymentMethod ? exp.paymentMethod.replace('_', ' ') : '—'} • {new Date(exp.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}
                                                    </p>
                                                </div>
                                                <div className="text-right font-mono">
                                                    <p className="font-medium">{formatINR(exp.amount)}</p>
                                                    {exp.taxAmount > 0 && (
                                                        <p className="text-[10px] text-[var(--text-muted)]">+{formatINR(exp.taxAmount)} tax</p>
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {/* Landed Cost */}
                                <div className="bg-[var(--bg-secondary)] p-4 border-t border-[var(--border)]">
                                    <div className="flex justify-between items-center text-sm mb-1">
                                        <span className="text-[var(--text-muted)]">Items Total</span>
                                        <span className="font-mono">{formatINR(po.totalAmount)}</span>
                                    </div>
                                    {expensesTotal > 0 && (
                                        <div className="flex justify-between items-center text-sm mb-1">
                                            <span className="text-[var(--text-muted)]">Additional Costs (incl. tax)</span>
                                            <span className="font-mono text-purple-400">+{formatINR(expensesTotal)}</span>
                                        </div>
                                    )}
                                    <div className="flex justify-between items-center pt-2 border-t border-[var(--border)]">
                                        <span className="font-semibold">Landed Cost</span>
                                        <span className="text-lg font-bold text-[var(--gold)] font-mono">{formatINR(landedCost)}</span>
                                    </div>
                                </div>
                            </div>
                        );
                    })()}
                </div>

                {/* Right Column: Receive Form (if active) */}
                <div className="lg:col-span-1">
                    {receiving && (
                        <div className="bg-[var(--bg-card)] border border-[var(--gold)] rounded-[var(--radius-lg)] p-5 sticky top-6">
                            <h3 className="font-bold text-lg mb-4 flex items-center gap-2" style={{ fontFamily: "var(--font-playfair)" }}>
                                <CheckCircle2 size={18} className="text-[var(--green-bright)]" />
                                Receive Items
                            </h3>

                            <form onSubmit={handleReceiveSubmit} className="space-y-5">
                                {(po.items ?? []).map((item: any) => {
                                    const remaining = getPendingQty(item);
                                    if (remaining <= 0) return null;

                                    return (
                                        <div key={item.id} className="p-3 bg-[var(--bg-secondary)] rounded-[var(--radius-md)] border border-[var(--border)]">
                                            <p className="text-sm font-semibold mb-2 truncate" title={item.product?.name || item.productName || "Item"}>{item.product?.name || item.productName || "Item"}</p>
                                            <div className="grid grid-cols-2 flex-col gap-2">
                                                <div>
                                                    <span className="text-[10px] text-[var(--text-muted)] uppercase tracking-wide">Qty (Max {remaining})</span>
                                                    <input
                                                        type="number" min="0" max={remaining}
                                                        value={receiveData[item.id]?.qty ?? 0}
                                                        onChange={(e) => setReceiveData({
                                                            ...receiveData,
                                                            [item.id]: {
                                                                ...(receiveData[item.id] || { batchNumber: "", expiryDate: "" }),
                                                                qty: Math.max(0, Math.min(remaining, Number(e.target.value)))
                                                            }
                                                        })}
                                                        className="w-full px-2 py-1.5 text-sm rounded bg-[var(--bg-primary)] border border-[var(--border)] font-mono focus:border-[var(--gold)] focus:outline-none"
                                                    />
                                                </div>
                                                <div>
                                                    <span className="text-[10px] text-[var(--text-muted)] uppercase tracking-wide">Batch No.</span>
                                                    <input
                                                        type="text"
                                                        placeholder="Optional"
                                                        value={receiveData[item.id]?.batchNumber ?? ""}
                                                        onChange={(e) => setReceiveData({
                                                            ...receiveData,
                                                            [item.id]: {
                                                                ...(receiveData[item.id] || { qty: remaining, expiryDate: "" }),
                                                                batchNumber: e.target.value
                                                            }
                                                        })}
                                                        className="w-full px-2 py-1.5 text-sm rounded bg-[var(--bg-primary)] border border-[var(--border)] focus:border-[var(--gold)] focus:outline-none"
                                                    />
                                                </div>
                                                <div className="col-span-2">
                                                    <span className="text-[10px] text-[var(--text-muted)] uppercase tracking-wide">Expiry Date</span>
                                                    <input
                                                        type="date"
                                                        value={receiveData[item.id]?.expiryDate ?? ""}
                                                        onChange={(e) => setReceiveData({
                                                            ...receiveData,
                                                            [item.id]: {
                                                                ...(receiveData[item.id] || { qty: remaining, batchNumber: "" }),
                                                                expiryDate: e.target.value
                                                            }
                                                        })}
                                                        className="w-full px-2 py-1.5 text-sm rounded bg-[var(--bg-primary)] border border-[var(--border)] focus:border-[var(--gold)] focus:outline-none"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}

                                <div className="pt-2 flex gap-2">
                                    <button
                                        type="button" onClick={() => setReceiving(false)}
                                        className="flex-1 px-4 py-2 text-sm border border-[var(--border)] rounded-[var(--radius-md)] hover:bg-[var(--bg-secondary)] transition"
                                    >Cancel</button>
                                    <button
                                        type="submit" disabled={receivePo.isPending}
                                        className="flex-1 px-4 py-2 text-sm bg-[var(--green-bright)] text-[var(--bg-primary)] font-semibold rounded-[var(--radius-md)] hover:opacity-90 transition disabled:opacity-50"
                                    >
                                        {receivePo.isPending ? "Saving..." : "Confirm Receipt"}
                                    </button>
                                </div>
                            </form>
                        </div>
                    )}
                </div>

            </div>
        </div>
    );
}
