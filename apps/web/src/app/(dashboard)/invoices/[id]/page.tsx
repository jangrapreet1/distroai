"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, FileText, Send, Download, CreditCard, CheckCircle, X, Link as LinkIcon, Receipt, QrCode, Truck, Sliders } from "lucide-react";
import { useInvoice, useRecordPayment, useOrgSettings, useUpdateOrgSettings } from "@/hooks/api-hooks";
import { formatDate, buildWhatsAppInvoiceLink, formatINR } from "@/lib/utils";
import apiClient from "@/lib/api-client";
import toast from "react-hot-toast";
import { UpiPaymentModal } from "@/components/modals/UpiPaymentModal";
import { EWayBillModal } from "@/components/modals/EWayBillModal";
import { ViewEWayBillModal } from "@/components/modals/ViewEWayBillModal";
import { CustomizeInvoiceModal } from "@/components/modals/CustomizeInvoiceModal";


const statusClass: Record<string, string> = { DRAFT: "badge-draft", SENT: "badge-sent", PARTIAL: "badge-partial", PAID: "badge-paid", OVERDUE: "badge-overdue", CANCELLED: "badge-cancelled" };

const PAYMENT_METHODS = ["CASH", "UPI", "CHEQUE", "BANK_TRANSFER", "CREDIT"] as const;

function RecordPaymentModal({ open, onClose, invoiceId, customerId, maxAmount }: {
    open: boolean; onClose: () => void; invoiceId: string; customerId: string; maxAmount: number;
}) {
    const recordPayment = useRecordPayment();
    const [amount, setAmount] = useState(maxAmount);
    const [method, setMethod] = useState<string>("CASH");
    const [referenceNumber, setReferenceNumber] = useState("");
    const [notes, setNotes] = useState("");

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (amount <= 0) return;
        recordPayment.mutate({ invoiceId, customerId, amount, method, referenceNumber: referenceNumber || undefined, notes: notes || undefined }, {
            onSuccess: () => { onClose(); },
        });
    };

    if (!open) return null;
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
            <div className="bg-[var(--bg-primary)] border border-[var(--border)] rounded-[var(--radius-lg)] w-full max-w-md shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between p-5 border-b border-[var(--border)]">
                    <h2 className="text-lg font-bold" style={{ fontFamily: "var(--font-playfair)" }}>Record Payment</h2>
                    <button onClick={onClose} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition"><X size={20} /></button>
                </div>
                <form onSubmit={handleSubmit} noValidate className="p-5 space-y-4">
                    <label>
                        <span className="text-xs text-[var(--text-muted)] mb-1 block">Amount (₹)</span>
                        <input type="number" min={0.01} max={maxAmount} step="1" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required className="w-full px-3 py-2 text-sm rounded-[var(--radius-md)] bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] focus:border-[var(--gold)] focus:outline-none transition" />
                        <p className="text-[10px] text-[var(--text-muted)] mt-1">Max: {formatINR(maxAmount)}</p>
                    </label>
                    <label>
                        <span className="text-xs text-[var(--text-muted)] mb-1 block">Payment Method</span>
                        <select value={method} onChange={(e) => setMethod(e.target.value)} className="w-full px-3 py-2 text-sm rounded-[var(--radius-md)] bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] focus:border-[var(--gold)] focus:outline-none transition">
                            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m.replace("_", " ")}</option>)}
                        </select>
                    </label>
                    <label>
                        <span className="text-xs text-[var(--text-muted)] mb-1 block">Reference Number</span>
                        <input value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} placeholder="UPI Ref / Cheque No." className="w-full px-3 py-2 text-sm rounded-[var(--radius-md)] bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--gold)] focus:outline-none transition" />
                    </label>
                    <label>
                        <span className="text-xs text-[var(--text-muted)] mb-1 block">Notes</span>
                        <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 text-sm rounded-[var(--radius-md)] bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] focus:border-[var(--gold)] focus:outline-none transition" />
                    </label>
                    <div className="flex justify-end gap-3 pt-2">
                        <button type="button" onClick={onClose} className="px-4 py-2 text-sm rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition">Cancel</button>
                        <button type="submit" disabled={recordPayment.isPending} className="px-6 py-2 text-sm font-semibold rounded-[var(--radius-md)] bg-[var(--green-bright)] text-[var(--bg-primary)] hover:opacity-90 disabled:opacity-50 transition">
                            {recordPayment.isPending ? "Recording..." : "Record Payment"}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}

export default function InvoiceDetailPage() {
    const params = useParams();
    const id = params.id as string;
    const { data, isLoading, refetch } = useInvoice(id);
    const { data: orgSettingsData } = useOrgSettings();
    const updateOrgSettings = useUpdateOrgSettings();
    const orgSettings = orgSettingsData?.data ?? orgSettingsData ?? {};
    const invoice = data?.data ?? data ?? {};
    const [showPayment, setShowPayment] = useState(false);
    const [showUpiModal, setShowUpiModal] = useState(false);
    const [showEWayBillModal, setShowEWayBillModal] = useState(false);
    const [showViewEwbModal, setShowViewEwbModal] = useState(false);
    const [showCustomizeModal, setShowCustomizeModal] = useState(false);
    const [ewbDetails, setEwbDetails] = useState<any>(null);
    const [pdfLoading, setPdfLoading] = useState(false);
    const [actionLoading, setActionLoading] = useState("");

    const items = invoice.items ?? [];
    const payments = invoice.payments ?? [];
    const customer = invoice.customer ?? {};

    const triggerBlobDownload = async (pdfUrl: string) => {
        const res = await apiClient.get(pdfUrl, { responseType: "blob" });
        const blob = res.data instanceof Blob ? res.data : new Blob([res.data], { type: "application/pdf" });
        if (blob.type && !blob.type.includes("pdf") && blob.size < 2000) {
            throw new Error("Invalid PDF response");
        }
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.setAttribute("download", `Invoice-${invoice.invoiceNumber ?? id}.pdf`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    };

    const handleGeneratePdf = async () => {
        setPdfLoading(true);
        try {
            if (invoice.pdfUrl) {
                await triggerBlobDownload(invoice.pdfUrl);
                toast.success("PDF Downloaded");
                setPdfLoading(false);
                return;
            }
            toast.loading("Generating PDF...", { id: "pdf-gen" });
            const genRes = await apiClient.post(`/api/v1/invoices/${id}/pdf`);
            const genData = genRes.data?.data ?? genRes.data;
            const immediateUrl = genData?.pdfUrl ?? genData?.url;
            if (immediateUrl) {
                await triggerBlobDownload(immediateUrl);
                toast.dismiss("pdf-gen");
                toast.success("PDF Downloaded");
                refetch();
                setPdfLoading(false);
                return;
            }
            // Fallback poll for async worker-based PDF generation
            let attempts = 0;
            const maxAttempts = 10;
            const pollInterval = 2000;
            const poll = async (): Promise<void> => {
                attempts++;
                const refreshed = await apiClient.get(`/api/v1/invoices/${id}`);
                const inv = refreshed.data?.data ?? refreshed.data;
                if (inv?.pdfUrl) {
                    await triggerBlobDownload(inv.pdfUrl);
                    toast.success("PDF Downloaded");
                    refetch();
                } else if (attempts < maxAttempts) {
                    await new Promise(r => setTimeout(r, pollInterval));
                    return poll();
                } else {
                    toast.error("PDF generation is taking longer than expected. Please try again.");
                }
            };
            await poll();
            toast.dismiss("pdf-gen");
        } catch {
            toast.dismiss("pdf-gen");
            toast.error("PDF download failed");
        }
        setPdfLoading(false);
    };

    const handleSend = async (channel: string) => {
        setActionLoading(channel);
        try {
            await apiClient.post(`/api/v1/invoices/${id}/send`, { channels: [channel] });
            toast.success(`Invoice sent via ${channel}`);
        } catch {
            toast.error(`Failed to send via ${channel}`);
        }
        setActionLoading("");
    };

    const handleAction = async (actionDesc: string, url: string) => {
        setActionLoading(actionDesc);
        try {
            const res = await apiClient.post(url);
            const payload = res.data?.data ?? res.data;
            if (actionDesc === "Create Payment Link") {
                const link = payload?.paymentLink;
                if (link) {
                    try {
                        await navigator.clipboard.writeText(link);
                        toast.success("UPI Payment link copied to clipboard!");
                    } catch {
                        toast.success(`Payment link ready: ${link}`);
                    }
                } else {
                    toast.error("Please configure your Business UPI ID in Settings → Bank & UPI first.");
                }
            } else {
                toast.success(`${actionDesc} successful`);
            }
            refetch();
        } catch {
            toast.error(`${actionDesc} failed`);
        }
        setActionLoading("");
    };

    if (isLoading) {
        return (
            <div className="max-w-4xl mx-auto space-y-4">
                <div className="skeleton h-8 w-48 rounded" />
                <div className="skeleton h-64 rounded-[var(--radius-md)]" />
            </div>
        );
    }

    return (
        <div className="max-w-4xl mx-auto">
            {/* Header */}
            <div className="mb-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                        <Link href="/invoices" className="p-2 rounded-lg border border-[var(--border)] hover:bg-[var(--bg-card)] transition shrink-0">
                            <ArrowLeft size={18} className="text-[var(--text-muted)]" />
                        </Link>
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2.5">
                                <h1 className="text-2xl font-bold whitespace-nowrap text-[var(--text-primary)]" style={{ fontFamily: "var(--font-playfair)" }}>
                                    {invoice.invoiceNumber ?? "Invoice"}
                                </h1>
                                <span className={`inline-block px-2.5 py-0.5 rounded-full text-xs font-medium ${statusClass[invoice.status as string] ?? "badge-draft"}`}>{invoice.status as string}</span>
                                {invoice.eWayBillNumber && (
                                    <button
                                        type="button"
                                        onClick={() => setShowViewEwbModal(true)}
                                        title="Click to view e-Way Bill Slip (Form GST EWB-01)"
                                        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 hover:bg-cyan-500/25 transition cursor-pointer"
                                    >
                                        <Truck size={12} /> EWB: {invoice.eWayBillNumber}
                                    </button>
                                )}
                                {invoice.eInvoiceIrn && (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                        <CheckCircle size={12} /> IRN Active
                                    </span>
                                )}
                                {invoice.customOptions?.showGstNumber === false && (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                                        Non-GST / Bill of Supply
                                    </span>
                                )}
                            </div>
                            <p className="text-xs text-[var(--text-muted)] mt-1">
                                Issued {formatDate(invoice.invoiceDate ?? invoice.createdAt)} · Due {formatDate(invoice.dueDate)}
                            </p>
                        </div>
                    </div>
                    {((invoice.balanceAmount as number) ?? 0) > 0 && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                onClick={() => setShowUpiModal(true)}
                                className="flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-[var(--radius-md)] border border-[var(--gold)]/40 bg-[var(--gold)]/10 text-[var(--gold)] hover:bg-[var(--gold)]/20 transition cursor-pointer"
                            >
                                <QrCode size={14} /> Pay via UPI QR
                            </button>
                            <button onClick={() => setShowPayment(true)} className="flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-[var(--radius-md)] bg-[var(--green-bright)] text-[var(--bg-primary)] hover:opacity-90 transition cursor-pointer">
                                <CreditCard size={14} /> Record Payment
                            </button>
                        </div>
                    )}
                </div>

                {/* Action Toolbar */}
                <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-[var(--radius-md)] bg-[var(--bg-card)] border border-[var(--border)]">
                    <button
                        onClick={() => setShowCustomizeModal(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] border border-[var(--gold)]/50 bg-[var(--gold)]/10 text-[var(--gold)] hover:bg-[var(--gold)]/20 transition font-medium cursor-pointer"
                        title="Customize invoice fields (GSTIN, PAN, HSN, bank details, terms) and print/download"
                    >
                        <Sliders size={14} /> Customize & Print
                    </button>
                    <button onClick={handleGeneratePdf} disabled={pdfLoading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition disabled:opacity-50 cursor-pointer">
                        <Download size={14} /> {pdfLoading ? "Downloading..." : "Download PDF"}
                    </button>
                    {invoice.eWayBillNumber ? (
                        <button
                            onClick={() => setShowViewEwbModal(true)}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] border border-cyan-500/40 bg-cyan-500/10 text-cyan-400 hover:bg-cyan-500/20 transition font-medium cursor-pointer"
                        >
                            <Truck size={14} /> View e-Way Bill
                        </button>
                    ) : (
                        <button
                            onClick={() => setShowEWayBillModal(true)}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] border border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/10 transition cursor-pointer"
                        >
                            <Truck size={14} /> e-Way Bill
                        </button>
                    )}
                    {!invoice.eInvoiceIrn && (
                        <button onClick={() => handleAction("Generate E-Invoice", `/api/v1/invoices/${id}/e-invoice`)} disabled={!!actionLoading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition disabled:opacity-50 cursor-pointer">
                            <Receipt size={14} /> {actionLoading === "Generate E-Invoice" ? "..." : "E-Invoice"}
                        </button>
                    )}
                    <button onClick={() => handleAction("Create Payment Link", `/api/v1/invoices/${id}/payment-link`)} disabled={!!actionLoading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--purple)] hover:bg-[var(--bg-secondary)] transition disabled:opacity-50 cursor-pointer">
                        <LinkIcon size={14} /> {actionLoading === "Create Payment Link" ? "..." : "Payment Link"}
                    </button>
                    {invoice.customer?.phone && (
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={() => handleSend("whatsapp")}
                                disabled={!!actionLoading}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] bg-[#25D366]/15 border border-[#25D366]/40 text-[#25D366] hover:bg-[#25D366]/25 font-semibold transition disabled:opacity-50 cursor-pointer"
                                title="Send official PDF invoice and 1-tap UPI payment link to customer's WhatsApp"
                            >
                                <Send size={14} className={actionLoading === "whatsapp" ? "animate-spin" : ""} />
                                {actionLoading === "whatsapp" ? "Sending..." : "WhatsApp"}
                            </button>
                            <a
                                href={buildWhatsAppInvoiceLink({
                                    customerPhone: invoice.customer.phone,
                                    customerName: invoice.customer.name ?? "Customer",
                                    invoiceNumber: invoice.invoiceNumber,
                                    invoiceAmount: invoice.totalAmount,
                                    balanceAmount: invoice.balanceAmount,
                                    invoiceId: id,
                                    upiId: invoice.organization?.settings?.upiId,
                                    orgName: invoice.organization?.name,
                                })}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1 px-2 py-1.5 text-xs rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--text-muted)] hover:text-[#25D366] hover:bg-[var(--bg-secondary)] transition"
                                title="Open in WhatsApp Web"
                            >
                                Web
                            </a>
                        </div>
                    )}
                    {invoice.customer?.email && (
                        <button onClick={() => handleSend("email")} disabled={!!actionLoading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm rounded-[var(--radius-md)] border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition disabled:opacity-50 cursor-pointer">
                            <Send size={14} /> {actionLoading === "email" ? "..." : "Email"}
                        </button>
                    )}
                </div>
            </div>

            {/* Invoice Info */}
            <div className="grid lg:grid-cols-3 gap-4 mb-6">
                <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-md)] p-5">
                    <h3 className="text-xs text-[var(--text-muted)] uppercase tracking-wider mb-3">Customer</h3>
                    <p className="font-semibold">{customer.name ?? "—"}</p>
                    <p className="text-sm text-[var(--text-secondary)]">{customer.phone ?? ""}</p>
                    {customer.gstNumber && <p className="text-xs text-[var(--text-muted)] mt-1">GST: {customer.gstNumber}</p>}
                </div>
                <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-md)] p-5">
                    <h3 className="text-xs text-[var(--text-muted)] uppercase tracking-wider mb-3">Dates</h3>
                    <div className="space-y-1">
                        <p className="text-sm"><span className="text-[var(--text-muted)]">Invoice:</span> {formatDate(invoice.invoiceDate ?? invoice.createdAt)}</p>
                        <p className="text-sm"><span className="text-[var(--text-muted)]">Due:</span> {formatDate(invoice.dueDate)}</p>
                    </div>
                </div>
                <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-md)] p-5">
                    <h3 className="text-xs text-[var(--text-muted)] uppercase tracking-wider mb-3">Amounts</h3>
                    <div className="space-y-1">
                        <p className="text-sm"><span className="text-[var(--text-muted)]">Total:</span> <span style={{ fontFamily: "var(--font-mono)" }}>{formatINR((invoice.totalAmount as number) ?? 0)}</span></p>
                        <p className="text-sm"><span className="text-[var(--text-muted)]">Paid:</span> <span className="text-[var(--green-bright)]" style={{ fontFamily: "var(--font-mono)" }}>{formatINR((invoice.paidAmount as number) ?? 0)}</span></p>
                        <p className="text-sm font-semibold"><span className="text-[var(--text-muted)]">Balance:</span> <span style={{ fontFamily: "var(--font-mono)", color: ((invoice.balanceAmount as number) ?? 0) > 0 ? "var(--orange)" : "var(--green-bright)" }}>{formatINR((invoice.balanceAmount as number) ?? 0)}</span></p>
                    </div>
                </div>
            </div>

            {/* Line Items */}
            <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-md)] mb-6 overflow-x-auto">
                <div className="p-5 border-b border-[var(--border)]">
                    <h3 className="font-semibold">Line Items</h3>
                </div>
                <table className="w-full text-sm">
                    <thead>
                        <tr className="border-b border-[var(--border)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
                            <th className="text-left p-4">Product</th>
                            <th className="text-center p-4">Qty</th>
                            <th className="text-right p-4">Price</th>
                            <th className="text-right p-4">Tax</th>
                            <th className="text-right p-4">Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        {(Array.isArray(items) ? items : []).map((item: Record<string, unknown>, i: number) => {
                            const splitTax = ((item.cgstAmount as number) ?? 0) + ((item.sgstAmount as number) ?? 0) + ((item.igstAmount as number) ?? 0);
                            const taxAmt = splitTax > 0 ? splitTax : ((item.taxAmount as number) ?? 0);
                            const itemTaxRate = (item.gstRate as number) ?? (item.taxRate as number) ?? 0;
                            return (
                                <tr key={i} className="border-b border-[var(--border)]">
                                    <td className="p-4">
                                        <p className="font-medium">{String((item.product as Record<string, unknown>)?.name ?? item.productName ?? item.productId ?? "")}</p>
                                        {((item.product as Record<string, unknown>)?.sku as string) && <p className="text-xs text-[var(--text-muted)]">SKU: {String((item.product as Record<string, unknown>).sku)}</p>}
                                    </td>
                                    <td className="p-4 text-center" style={{ fontFamily: "var(--font-mono)" }}>{item.quantity as number} {item.unit as string}</td>
                                    <td className="p-4 text-right" style={{ fontFamily: "var(--font-mono)" }}>
                                        {formatINR((item.price as number) ?? 0)}
                                        {((item.discount as number) ?? 0) > 0 && <span className="block text-[10px] text-[var(--green-bright)]">- {formatINR(item.discount as number)}</span>}
                                    </td>
                                    <td className="p-4 text-right text-[var(--text-muted)]" style={{ fontFamily: "var(--font-mono)" }}>
                                        {formatINR(taxAmt)}
                                        <span className="text-[10px] ml-1">({itemTaxRate}%)</span>
                                    </td>
                                    <td className="p-4 text-right font-semibold" style={{ fontFamily: "var(--font-mono)" }}>{formatINR((item.totalAmount as number) ?? 0)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                {/* Totals */}
                <div className="p-5 border-t border-[var(--border)]">
                    <div className="flex justify-end">
                        <div className="space-y-1 text-sm w-64">
                            <div className="flex justify-between"><span className="text-[var(--text-muted)]">Subtotal</span><span style={{ fontFamily: "var(--font-mono)" }}>{formatINR((invoice.subtotalAmount as number) ?? (invoice.subtotal as number) ?? (invoice.totalAmount as number) ?? 0)}</span></div>
                            {((invoice.discountAmount as number) ?? 0) > 0 && (
                                <div className="flex justify-between"><span className="text-[var(--text-muted)]">Discount</span><span className="text-[var(--green-bright)]" style={{ fontFamily: "var(--font-mono)" }}>-{formatINR((invoice.discountAmount as number) ?? 0)}</span></div>
                            )}
                            {((invoice.cgstAmount as number) ?? 0) > 0 || ((invoice.sgstAmount as number) ?? 0) > 0 ? (
                                <>
                                    <div className="flex justify-between"><span className="text-[var(--text-muted)]">CGST</span><span style={{ fontFamily: "var(--font-mono)" }}>{formatINR((invoice.cgstAmount as number) ?? 0)}</span></div>
                                    <div className="flex justify-between"><span className="text-[var(--text-muted)]">SGST</span><span style={{ fontFamily: "var(--font-mono)" }}>{formatINR((invoice.sgstAmount as number) ?? 0)}</span></div>
                                </>
                            ) : (
                                <div className="flex justify-between"><span className="text-[var(--text-muted)]">GST</span><span style={{ fontFamily: "var(--font-mono)" }}>{formatINR((invoice.taxAmount as number) ?? 0)}</span></div>
                            )}
                            {((invoice.igstAmount as number) ?? 0) > 0 && (
                                <div className="flex justify-between"><span className="text-[var(--text-muted)]">IGST</span><span style={{ fontFamily: "var(--font-mono)" }}>{formatINR(invoice.igstAmount as number)}</span></div>
                            )}
                            <div className="flex justify-between pt-2 border-t border-[var(--border)] font-bold">
                                <span>Net Amount</span><span style={{ fontFamily: "var(--font-mono)" }}>{formatINR((invoice.totalAmount as number) ?? 0)}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Payment History */}
            <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-md)] overflow-x-auto">
                <div className="p-5 border-b border-[var(--border)]">
                    <h3 className="font-semibold">Payment History</h3>
                </div>
                {(Array.isArray(payments) ? payments : []).length === 0 ? (
                    <div className="p-8 text-center text-[var(--text-muted)]">No payments recorded yet</div>
                ) : (
                    <table className="w-full text-sm">
                        <thead>
                            <tr className="border-b border-[var(--border)] text-[var(--text-muted)] text-xs uppercase tracking-wider">
                                <th className="text-left p-4">Date</th><th className="text-left p-4">Method</th><th className="text-right p-4">Amount</th><th className="text-left p-4">Reference</th>
                            </tr>
                        </thead>
                        <tbody>
                            {(Array.isArray(payments) ? payments : []).map((p: Record<string, unknown>, i: number) => (
                                <tr key={i} className="border-b border-[var(--border)]">
                                    <td className="p-4 text-[var(--text-secondary)]">{formatDate(p.paidAt as string ?? p.createdAt as string)}</td>
                                    <td className="p-4"><span className="px-2 py-0.5 rounded-full text-xs bg-[var(--gold)]/15 text-[var(--gold)]">{(p.method as string)?.replace("_", " ")}</span></td>
                                    <td className="p-4 text-right text-[var(--green-bright)]" style={{ fontFamily: "var(--font-mono)" }}>{formatINR((p.amount as number) ?? 0)}</td>
                                    <td className="p-4 text-[var(--text-muted)]">{(p.referenceNumber as string) ?? "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>

            {invoice.notes && (
                <div className="mt-4 bg-[var(--bg-card)] border border-[var(--border)] rounded-[var(--radius-md)] p-5">
                    <h3 className="text-xs text-[var(--text-muted)] uppercase tracking-wider mb-2">Notes</h3>
                    <p className="text-sm text-[var(--text-secondary)]">{invoice.notes as string}</p>
                </div>
            )}

            <RecordPaymentModal
                open={showPayment}
                onClose={() => { setShowPayment(false); refetch(); }}
                invoiceId={id}
                customerId={invoice.customerId as string ?? ""}
                maxAmount={(invoice.balanceAmount as number) ?? 0}
            />

            <UpiPaymentModal
                isOpen={showUpiModal}
                onClose={() => setShowUpiModal(false)}
                invoiceNumber={invoice.invoiceNumber ?? "INV"}
                amount={Number(invoice.balanceAmount ?? invoice.totalAmount ?? 0)}
                upiId={orgSettings?.upiId || invoice.organization?.settings?.upiId || "sharmadistro@icici"}
                orgName={invoice.organization?.name || "DistroAI Merchant"}
                onPaymentConfirmed={() => refetch()}
                onSaveUpiId={async (newUpiId) => {
                    await updateOrgSettings.mutateAsync({ upiId: newUpiId });
                    refetch();
                }}
            />

            <EWayBillModal
                isOpen={showEWayBillModal}
                onClose={() => setShowEWayBillModal(false)}
                invoiceId={id}
                invoiceNumber={invoice.invoiceNumber ?? "INV"}
                totalAmount={Number(invoice.totalAmount ?? 0)}
                customerName={customer.name ?? "Customer"}
                customerCity={customer.city}
                onSuccess={(result) => {
                    setEwbDetails(result);
                    refetch();
                    setShowViewEwbModal(true);
                }}
            />

            <ViewEWayBillModal
                isOpen={showViewEwbModal}
                onClose={() => setShowViewEwbModal(false)}
                invoice={invoice}
                ewbDetails={ewbDetails ?? invoice.ewayBillDetails}
            />

            <CustomizeInvoiceModal
                open={showCustomizeModal}
                onClose={() => setShowCustomizeModal(false)}
                invoice={invoice}
                onUpdated={() => refetch()}
            />
        </div>
    );
}
