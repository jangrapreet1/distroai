import type { RTKStatementData } from "@/types/customer-transactions";
import type { SupplierStatementData } from "@/lib/server/standalone-store";

function escapePdfText(input: string): string {
    const ascii = input
        .replace(/₹/g, "Rs.")
        .replace(/[—–]/g, "-")
        .replace(/×/g, "x")
        .replace(/½/g, ".5")
        .replace(/[^\x20-\x7E]/g, " ");
    return ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function formatAmount(val: number | null | undefined): string {
    if (val === null || val === undefined) return "-";
    return `Rs.${Number(val).toLocaleString("en-IN")}`;
}

function formatDateDDMMYYYY(val: string | null | undefined): string {
    if (!val) return "-";
    const m = String(val).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : String(val);
}

function wrapText(text: string, maxChars: number): string[] {
    const cleaned = text.replace(/\s+/g, " ").trim();
    if (!cleaned) return ["-"];
    if (cleaned.length <= maxChars) return [cleaned];

    const words = cleaned.split(" ");
    const lines: string[] = [];
    let current = "";
    for (const w of words) {
        if (!current) {
            current = w.length > maxChars ? w.slice(0, maxChars) : w;
        } else if (current.length + 1 + w.length <= maxChars) {
            current += " " + w;
        } else {
            lines.push(current);
            current = w.length > maxChars ? w.slice(0, maxChars) : w;
        }
    }
    if (current) lines.push(current);
    return lines;
}

function drawText(font: "F1" | "F2", size: number, x: number, y: number, text: string): string {
    return `BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${escapePdfText(text)}) Tj ET\n`;
}

function drawLine(x1: number, y1: number, x2: number, y2: number, width = 0.6): string {
    return `${width} w ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S\n`;
}

function assemblePdfFromStreams(pages: string[], pageWidth: number, pageHeight: number): Buffer {
    const objects: string[] = [];
    const pageObjIds: number[] = [];

    // 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
    objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    objects.push(""); // Placeholder for Pages (obj 2)
    objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
    objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n");

    let nextId = 5;
    for (const content of pages) {
        const contentObjId = nextId++;
        const pageObjId = nextId++;
        const contentLen = Buffer.byteLength(content, "latin1");
        objects.push(
            `${contentObjId} 0 obj\n<< /Length ${contentLen} >>\nstream\n${content}endstream\nendobj\n`
        );
        objects.push(
            `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
        );
        pageObjIds.push(pageObjId);
    }

    objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>\nendobj\n`;

    let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const offsets: number[] = [0];
    for (const obj of objects) {
        offsets.push(Buffer.byteLength(pdf, "latin1"));
        pdf += obj;
    }

    const xrefOffset = Buffer.byteLength(pdf, "latin1");
    pdf += `xref\n0 ${objects.length + 1}\n`;
    pdf += "0000000000 65535 f \n";
    for (let i = 1; i < offsets.length; i++) {
        pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return Buffer.from(pdf, "latin1");
}

export function buildStatementPdfBuffer(statement: RTKStatementData): Buffer {
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const left = 36;
    const right = pageWidth - 36;

    const pages: string[] = [];
    let stream = "";
    let y = pageHeight - 48;

    const addHeader = (continued = false) => {
        y = pageHeight - 44;
        stream += drawText("F2", 15, left, y, statement.organization.name || "DistroAI");
        y -= 15;
        const orgMeta = [
            statement.organization.address,
            statement.organization.city,
            statement.organization.state,
            statement.organization.gstin ? `GSTIN: ${statement.organization.gstin}` : "",
        ]
            .filter(Boolean)
            .join(", ");
        if (orgMeta) {
            stream += drawText("F1", 8.5, left, y, orgMeta.slice(0, 95));
            y -= 13;
        }
        stream += drawLine(left, y, right, y, 0.8);
        y -= 16;

        const title = `RTK - ${(statement.customer.name || "CUSTOMER").toUpperCase()} ACCOUNT SUMMARY${continued ? " (CONT.)" : ""}`;
        stream += drawText("F2", 11, left, y, title);
        stream += drawText("F1", 9, right - 120, y, `Date: ${formatDateDDMMYYYY(statement.statementDate)}`);
        y -= 14;
        stream += drawText("F1", 9, left, y, `Customer: ${statement.customer.name}${statement.customer.phone ? ` (${statement.customer.phone})` : ""}`);
        y -= 16;

        // Table Header
        stream += drawLine(left, y + 8, right, y + 8, 0.8);
        stream += drawText("F2", 8.5, left, y - 2, "Date");
        stream += drawText("F2", 8.5, left + 70, y - 2, "Particulars / Details");
        stream += drawText("F2", 8.5, right - 210, y - 2, "Amount");
        stream += drawText("F2", 8.5, right - 140, y - 2, "Returned");
        stream += drawText("F2", 8.5, right - 70, y - 2, "Payment");
        y -= 10;
        stream += drawLine(left, y, right, y, 0.8);
        y -= 14;
    };

    addHeader(false);

    const rows = statement.rows || [];
    if (rows.length === 0) {
        stream += drawText("F1", 9.5, left, y, "No transactions recorded for the selected period.");
        y -= 20;
    } else {
        for (const row of rows) {
            const descLines = wrapText(row.particulars || "-", 48);
            const rowHeight = Math.max(15, descLines.length * 11 + 5);
            if (y - rowHeight < 110) {
                pages.push(stream);
                stream = "";
                addHeader(true);
            }

            stream += drawText("F1", 8.5, left, y, formatDateDDMMYYYY(row.date));
            if (Array.isArray(row.items) && row.items.length > 0) {
                const isReturn = row.returnedAmount != null && row.goodsGivenAmount == null;
                row.items.forEach((it, itemIdx) => {
                    if (itemIdx > 0) y -= 12;
                    const itemLine = `${it.productName} (${it.quantity}${it.unit ? ` ${it.unit}` : ""} @ Rs.${Number(it.unitPrice).toLocaleString("en-IN")}${it.unit ? `/${it.unit}` : ""})`;
                    const itemAmt = it.amount ?? it.quantity * it.unitPrice;
                    stream += drawText("F1", 8.5, left + 70, y, itemLine.slice(0, 48));
                    stream += drawText("F1", 8.5, right - 210, y, isReturn ? "-" : formatAmount(itemAmt));
                    stream += drawText("F1", 8.5, right - 140, y, isReturn ? formatAmount(itemAmt) : "-");
                    stream += drawText("F1", 8.5, right - 70, y, itemIdx === 0 ? formatAmount(row.paymentReceivedAmount) : "-");
                });
            } else {
                stream += drawText("F1", 8.5, left + 70, y, descLines[0]);
                stream += drawText("F1", 8.5, right - 210, y, formatAmount(row.goodsGivenAmount));
                stream += drawText("F1", 8.5, right - 140, y, formatAmount(row.returnedAmount));
                stream += drawText("F1", 8.5, right - 70, y, formatAmount(row.paymentReceivedAmount));

                for (let li = 1; li < descLines.length; li++) {
                    y -= 11;
                    stream += drawText("F1", 8.5, left + 70, y, descLines[li]);
                }
            }

            y -= 8;
            stream += drawLine(left, y, right, y, 0.25);
            y -= 13;
        }
    }

    // Summary Box
    if (y < 120) {
        pages.push(stream);
        stream = "";
        addHeader(true);
    }

    y -= 6;
    stream += drawLine(right - 220, y, right, y, 0.8);
    y -= 14;
    stream += drawText("F1", 9, right - 215, y, "TOTAL GOODS GIVEN:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(statement.summary.totalGoodsGiven));
    y -= 13;
    stream += drawText("F1", 9, right - 215, y, "LESS GOODS RETURNED:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(statement.summary.totalGoodsReturned));
    y -= 13;
    stream += drawText("F1", 9, right - 215, y, "LESS PAYMENTS RECEIVED:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(statement.summary.totalPaymentsReceived));
    y -= 13;
    if (statement.summary.totalAdjustments !== 0) {
        stream += drawText("F1", 9, right - 215, y, "NET ADJUSTMENTS:");
        stream += drawText("F2", 9, right - 85, y, formatAmount(statement.summary.totalAdjustments));
        y -= 13;
    }
    stream += drawLine(right - 220, y + 6, right, y + 6, 0.8);
    y -= 6;
    const net = statement.summary.netBalance;
    const suffix = net > 0 ? "Dr" : net < 0 ? "Cr" : "Nil";
    stream += drawText("F2", 10.5, right - 215, y, "BALANCE:");
    stream += drawText("F2", 10.5, right - 85, y, `${formatAmount(Math.abs(net))} ${suffix}`);

    pages.push(stream);
    return assemblePdfFromStreams(pages, pageWidth, pageHeight);
}

export interface InvoicePdfInput {
    invoiceNumber: string;
    status: string;
    createdAt: string;
    dueDate: string;
    subtotal: number;
    taxAmount: number;
    netAmount: number;
    totalAmount: number;
    paidAmount: number;
    balanceAmount: number;
    customer: {
        name: string;
        phone?: string;
        gstin?: string;
        city?: string;
        state?: string;
    };
    items: Array<{
        productName?: string;
        sku?: string;
        quantity: number;
        unit?: string;
        price?: number;
        unitPrice?: number;
        discount?: number;
        taxRate?: number;
        taxAmount?: number;
        totalAmount?: number;
        total?: number;
        product?: { name?: string; sku?: string; unit?: string };
    }>;
}

export interface OrgPdfInput {
    name: string;
    gstNumber?: string;
    phone?: string;
    city?: string;
    state?: string;
    address?: string;
    settings?: Record<string, unknown>;
}

export interface InvoicePdfCustomOptions {
    title?: string;
    subtitle?: string;
    showGstNumber?: boolean;
    showPanNumber?: boolean;
    showHsnCode?: boolean;
    showDiscountCol?: boolean;
    showTaxBreakup?: boolean;
    showUnit?: boolean;
    showPlaceOfSupply?: boolean;
    showShipTo?: boolean;
    showBankDetails?: boolean;
    showUpiQr?: boolean;
    showAmountInWords?: boolean;
    showTerms?: boolean;
    customTerms?: string;
    showSignatory?: boolean;
    customNotes?: string;
}

function formatIsoDateShort(iso?: string): string {
    if (!iso) return "-";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    return d.toISOString().slice(0, 10);
}

export function buildInvoicePdfBuffer(
    invoice: InvoicePdfInput,
    org?: OrgPdfInput,
    options?: InvoicePdfCustomOptions
): Buffer {
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const left = 36;
    const right = pageWidth - 36;

    const showGst = options?.showGstNumber !== false;
    const includeTax = showGst && options?.showTaxBreakup !== false;
    const showUnit = options?.showUnit !== false;
    const docTitle = options?.title || (showGst ? "TAX INVOICE" : "BILL OF SUPPLY");
    const docSubtitle = options?.subtitle || "";

    const pages: string[] = [];
    let stream = "";
    let y = pageHeight - 44;

    const addHeader = (continued = false) => {
        y = pageHeight - 44;
        stream += drawText("F2", 16, left, y, org?.name || "DistroAI");
        stream += drawText("F2", 12, right - 165, y, `${docTitle}${continued ? " (CONT.)" : ""}`.slice(0, 26));
        y -= 15;
        const orgMeta = [
            org?.address,
            org?.city,
            org?.state,
            showGst && org?.gstNumber ? `GSTIN: ${org.gstNumber}` : "",
        ]
            .filter(Boolean)
            .join(", ");
        if (orgMeta) {
            stream += drawText("F1", 8.5, left, y, orgMeta.slice(0, 74));
        }
        stream += drawText("F1", 9, right - 165, y, docSubtitle ? `${invoice.invoiceNumber} (${docSubtitle.slice(0, 18)})` : `No: ${invoice.invoiceNumber}`);
        y -= 13;
        if (org?.phone) {
            stream += drawText("F1", 8.5, left, y, `Phone: ${org.phone}`);
        }
        stream += drawText("F1", 8.5, right - 165, y, `Date: ${formatIsoDateShort(invoice.createdAt)}`);
        y -= 12;
        stream += drawText("F1", 8.5, right - 165, y, `Due: ${formatIsoDateShort(invoice.dueDate)}`);
        y -= 10;
        stream += drawLine(left, y, right, y, 0.8);
        y -= 16;

        stream += drawText("F2", 9, left, y, "Bill To:");
        stream += drawText("F1", 9, left + 45, y, invoice.customer?.name || "Customer");
        stream += drawText("F2", 8.5, right - 165, y, `Status: ${invoice.status || "ISSUED"}`);
        y -= 13;
        const custMeta = [
            invoice.customer?.phone ? `Ph: ${invoice.customer.phone}` : "",
            options?.showPlaceOfSupply !== false ? invoice.customer?.city : "",
            options?.showPlaceOfSupply !== false ? invoice.customer?.state : "",
            showGst && invoice.customer?.gstin ? `GSTIN: ${invoice.customer.gstin}` : "",
        ]
            .filter(Boolean)
            .join("  |  ");
        if (custMeta) {
            stream += drawText("F1", 8.5, left + 45, y, custMeta.slice(0, 80));
            y -= 14;
        } else {
            y -= 6;
        }

        // Table Header
        stream += drawLine(left, y + 6, right, y + 6, 0.8);
        stream += drawText("F2", 8.5, left, y - 4, "Item / Description");
        stream += drawText("F2", 8.5, right - 225, y - 4, "Qty");
        stream += drawText("F2", 8.5, right - 170, y - 4, "Rate");
        if (includeTax) {
            stream += drawText("F2", 8.5, right - 115, y - 4, "GST");
        }
        stream += drawText("F2", 8.5, right - 60, y - 4, "Amount");
        y -= 12;
        stream += drawLine(left, y, right, y, 0.8);
        y -= 14;
    };

    addHeader(false);

    const items = invoice.items || [];
    let preTaxSum = 0;
    if (items.length === 0) {
        preTaxSum = Number(invoice.subtotal || 0);
        stream += drawText("F1", 9.5, left, y, "No line items on this invoice.");
        y -= 20;
    } else {
        for (const item of items) {
            const itemName = item.product?.name || item.productName || "Item";
            const nameLines = wrapText(itemName, 44);
            const rowHeight = Math.max(15, nameLines.length * 11 + 5);
            if (y - rowHeight < 130) {
                pages.push(stream);
                stream = "";
                addHeader(true);
            }

            const unitStr = showUnit ? (item.product?.unit || item.unit || "") : "";
            const qtyText = `${item.quantity} ${unitStr}`.trim();
            const rateVal = Number(item.price ?? item.unitPrice ?? 0);
            const discountVal = Number(item.discount ?? 0);
            const taxVal = includeTax ? Number(item.taxAmount ?? 0) : 0;
            const lineBase = Math.round(Math.max(0, rateVal * item.quantity - discountVal) * 100) / 100;
            preTaxSum += lineBase;
            const totalVal = includeTax ? Number(item.totalAmount ?? item.total ?? lineBase + taxVal) : lineBase;

            stream += drawText("F1", 8.5, left, y, nameLines[0]);
            stream += drawText("F1", 8.5, right - 225, y, qtyText.slice(0, 12));
            stream += drawText("F1", 8.5, right - 170, y, formatAmount(rateVal));
            if (includeTax) {
                stream += drawText("F1", 8.5, right - 115, y, `${formatAmount(taxVal)} (${item.taxRate ?? 0}%)`);
            }
            stream += drawText("F1", 8.5, right - 60, y, formatAmount(totalVal));

            for (let li = 1; li < nameLines.length; li++) {
                y -= 11;
                stream += drawText("F1", 8.5, left, y, nameLines[li]);
            }

            y -= 8;
            stream += drawLine(left, y, right, y, 0.25);
            y -= 13;
        }
    }

    if (y < 150) {
        pages.push(stream);
        stream = "";
        addHeader(true);
    }

    const effectiveSubtotal = includeTax
        ? Number(invoice.subtotal || 0)
        : Math.round((preTaxSum > 0 ? preTaxSum : Number(invoice.subtotal || 0)) * 100) / 100;
    const effectiveTotal = includeTax ? Number(invoice.totalAmount || 0) : effectiveSubtotal;
    const effectiveBalance = includeTax
        ? Number(invoice.balanceAmount || 0)
        : Math.round(Math.max(0, effectiveTotal - Number(invoice.paidAmount || 0)) * 100) / 100;

    y -= 6;
    stream += drawLine(right - 210, y, right, y, 0.8);
    y -= 14;
    stream += drawText("F1", 9, right - 205, y, "Subtotal:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(effectiveSubtotal));
    y -= 13;
    if (includeTax) {
        stream += drawText("F1", 9, right - 205, y, "Tax (GST):");
        stream += drawText("F2", 9, right - 85, y, formatAmount(invoice.taxAmount));
        y -= 13;
    }
    stream += drawText("F2", 10, right - 205, y, "Total Amount:");
    stream += drawText("F2", 10, right - 85, y, formatAmount(effectiveTotal));
    y -= 14;
    stream += drawText("F1", 9, right - 205, y, "Paid:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(invoice.paidAmount));
    y -= 13;
    stream += drawLine(right - 210, y + 6, right, y + 6, 0.8);
    y -= 6;
    stream += drawText("F2", 10.5, right - 205, y, "Balance Due:");
    stream += drawText("F2", 10.5, right - 85, y, formatAmount(effectiveBalance));

    const upiId = typeof org?.settings?.upiId === "string" ? org.settings.upiId : "";
    const bankName = typeof org?.settings?.bankName === "string" ? org.settings.bankName : "";
    const bankAcc = typeof org?.settings?.bankAccountNumber === "string" ? org.settings.bankAccountNumber : "";
    const bankIfsc = typeof org?.settings?.bankIfscCode === "string" ? org.settings.bankIfscCode : "";

    let footerY = y - 22;
    if (options?.showBankDetails !== false && (bankName || bankAcc)) {
        stream += drawText("F2", 8.5, left, footerY, `Bank: ${[bankName, bankAcc ? `A/c ${bankAcc}` : "", bankIfsc ? `IFSC ${bankIfsc}` : ""].filter(Boolean).join(" | ").slice(0, 88)}`);
        footerY -= 12;
    }
    if (options?.showUpiQr !== false && upiId) {
        stream += drawText("F1", 8.5, left, footerY, `Pay via UPI: ${upiId}`);
        footerY -= 12;
    }
    if (options?.customNotes) {
        stream += drawText("F1", 8.5, left, footerY, `Notes: ${options.customNotes.slice(0, 88)}`);
        footerY -= 12;
    }
    if (options?.showTerms !== false && options?.customTerms) {
        stream += drawText("F1", 8, left, footerY, `Terms: ${options.customTerms.slice(0, 90)}`);
        footerY -= 12;
    }
    if (options?.showSignatory !== false) {
        stream += drawText("F1", 8.5, right - 155, Math.min(footerY, y - 36), `For ${org?.name || "DistroAI"}`);
    }

    pages.push(stream);
    return assemblePdfFromStreams(pages, pageWidth, pageHeight);
}

export function buildSupplierStatementPdfBuffer(statement: SupplierStatementData): Buffer {
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const left = 36;
    const right = pageWidth - 36;

    const pages: string[] = [];
    let stream = "";
    let y = pageHeight - 48;

    const addHeader = (continued = false) => {
        y = pageHeight - 44;
        stream += drawText("F2", 15, left, y, statement.organization.name || "DistroAI");
        y -= 15;
        const orgMeta = [
            statement.organization.address,
            statement.organization.city,
            statement.organization.state,
            statement.organization.gstin ? `GSTIN: ${statement.organization.gstin}` : "",
        ]
            .filter(Boolean)
            .join(", ");
        if (orgMeta) {
            stream += drawText("F1", 8.5, left, y, orgMeta.slice(0, 95));
            y -= 13;
        }
        stream += drawLine(left, y, right, y, 0.8);
        y -= 16;

        const title = `SUPPLIER ACCOUNT SUMMARY - ${(statement.supplier.name || "SUPPLIER").toUpperCase()}${continued ? " (CONT.)" : ""}`;
        stream += drawText("F2", 11, left, y, title.slice(0, 62));
        stream += drawText("F1", 9, right - 120, y, `Date: ${formatDateDDMMYYYY(statement.statementDate)}`);
        y -= 14;
        stream += drawText("F1", 9, left, y, `Supplier: ${statement.supplier.name}${statement.supplier.phone ? ` (${statement.supplier.phone})` : ""}`);
        y -= 16;

        stream += drawLine(left, y + 8, right, y + 8, 0.8);
        stream += drawText("F2", 8.5, left, y - 2, "Date");
        stream += drawText("F2", 8.5, left + 65, y - 2, "Items / Description");
        stream += drawText("F2", 8.5, right - 220, y - 2, "Qty");
        stream += drawText("F2", 8.5, right - 175, y - 2, "Worth");
        stream += drawText("F2", 8.5, right - 115, y - 2, "Paid");
        stream += drawText("F2", 8.5, right - 60, y - 2, "Balance");
        y -= 10;
        stream += drawLine(left, y, right, y, 0.8);
        y -= 14;
    };

    addHeader(false);

    const rows = statement.rows || [];
    if (rows.length === 0) {
        stream += drawText("F1", 9.5, left, y, "No transactions or purchase orders found for this supplier.");
        y -= 20;
    } else {
        for (const row of rows) {
            const descLines = wrapText(row.itemName || "-", 38);
            const rowHeight = Math.max(15, descLines.length * 11 + 5);
            if (y - rowHeight < 110) {
                pages.push(stream);
                stream = "";
                addHeader(true);
            }

            stream += drawText("F1", 8.5, left, y, row.date || "-");
            stream += drawText("F1", 8.5, left + 65, y, descLines[0]);
            stream += drawText("F1", 8.5, right - 220, y, row.quantity != null ? String(row.quantity) : "-");
            stream += drawText("F1", 8.5, right - 175, y, formatAmount(row.worth));
            stream += drawText("F1", 8.5, right - 115, y, formatAmount(row.amountPaid));
            stream += drawText("F1", 8.5, right - 60, y, formatAmount(row.balance));

            for (let li = 1; li < descLines.length; li++) {
                y -= 11;
                stream += drawText("F1", 8.5, left + 65, y, descLines[li]);
            }

            y -= 8;
            stream += drawLine(left, y, right, y, 0.25);
            y -= 13;
        }
    }

    if (y < 120) {
        pages.push(stream);
        stream = "";
        addHeader(true);
    }

    y -= 6;
    stream += drawLine(right - 220, y, right, y, 0.8);
    y -= 14;
    stream += drawText("F1", 9, right - 215, y, "TOTAL WORTH RECEIVED:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(statement.summary.totalWorth));
    y -= 13;
    stream += drawText("F1", 9, right - 215, y, "LESS RETURNED:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(statement.summary.totalReturned));
    y -= 13;
    stream += drawText("F1", 9, right - 215, y, "LESS PAID:");
    stream += drawText("F2", 9, right - 85, y, formatAmount(statement.summary.totalPaid));
    y -= 13;
    stream += drawLine(right - 220, y + 6, right, y + 6, 0.8);
    y -= 6;
    stream += drawText("F2", 10.5, right - 215, y, "BALANCE (PAYABLE):");
    stream += drawText("F2", 10.5, right - 85, y, formatAmount(Math.abs(statement.summary.balance)));

    pages.push(stream);
    return assemblePdfFromStreams(pages, pageWidth, pageHeight);
}
