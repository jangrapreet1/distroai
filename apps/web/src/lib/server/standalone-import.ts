import crypto from "crypto";
import type { StandaloneStore, StoredOrderItem } from "@/lib/server/standalone-store";

export interface ParsedTable {
    headers: string[];
    rows: Record<string, string>[];
}

function normalizeHeader(h: string): string {
    return h
        .toLowerCase()
        .replace(/[^a-z0-9%]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function parseNumber(val: unknown): number {
    if (typeof val === "number") return Number.isFinite(val) ? val : 0;
    const cleaned = String(val ?? "")
        .replace(/[₹,\s]/g, "")
        .replace(/[^\d.-]/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
}

function cleanPhone(val: unknown): string {
    return String(val ?? "").replace(/\D/g, "").slice(-10);
}

function parseDateValue(val: unknown): string | null {
    const s = String(val ?? "").trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dmy = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
    if (dmy) {
        const dd = dmy[1].padStart(2, "0");
        const mm = dmy[2].padStart(2, "0");
        const yyyy = dmy[3].length === 2 ? (Number(dmy[3]) > 50 ? `19${dmy[3]}` : `20${dmy[3]}`) : dmy[3];
        return `${yyyy}-${mm}-${dd}`;
    }
    const ts = Date.parse(s);
    if (!Number.isNaN(ts)) {
        return new Date(ts).toISOString().split("T")[0];
    }
    return null;
}

function parseCsvRows(text: string, delimiter: string): string[][] {
    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentField = "";
    let inQuotes = false;

    const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    for (let i = 0; i < normalized.length; i++) {
        const ch = normalized[i];
        const next = normalized[i + 1];

        if (inQuotes) {
            if (ch === '"' && next === '"') {
                currentField += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                currentField += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === delimiter) {
            currentRow.push(currentField.trim());
            currentField = "";
        } else if (ch === "\n") {
            currentRow.push(currentField.trim());
            if (currentRow.some((c) => c.length > 0)) {
                rows.push(currentRow);
            }
            currentRow = [];
            currentField = "";
        } else {
            currentField += ch;
        }
    }

    currentRow.push(currentField.trim());
    if (currentRow.some((c) => c.length > 0)) {
        rows.push(currentRow);
    }
    return rows;
}

export function isBinarySpreadsheet(bytes: Uint8Array, fileName: string): boolean {
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    if (["xlsx", "xls", "docx"].includes(ext)) return true;
    // ZIP (xlsx/docx) or OLE2 (xls) signatures
    if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return true;
    if (bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) return true;
    return false;
}

export function parseCsvBufferToTable(text: string): ParsedTable {
    const firstNonEmpty = text
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .find((line) => line.trim().length > 0) ?? "";
    const tabCount = (firstNonEmpty.match(/\t/g) || []).length;
    const commaCount = (firstNonEmpty.match(/,/g) || []).length;
    const delimiter = tabCount > commaCount ? "\t" : ",";

    const matrix = parseCsvRows(text, delimiter);
    if (matrix.length === 0) {
        return { headers: [], rows: [] };
    }

    const headerIdx = Math.max(
        0,
        matrix.findIndex((r) => r.filter((c) => c.length > 0).length >= 2)
    );
    const rawHeaders = matrix[headerIdx].map((h, i) => h || `Column_${i + 1}`);
    const dataRows = matrix.slice(headerIdx + 1);

    const rows: Record<string, string>[] = [];
    for (const cells of dataRows) {
        if (!cells.some((c) => c.length > 0)) continue;
        const rowObj: Record<string, string> = {};
        rawHeaders.forEach((h, idx) => {
            rowObj[h] = cells[idx] ?? "";
        });
        rows.push(rowObj);
    }

    return { headers: rawHeaders, rows };
}

function detectMapping(headers: string[], synonyms: Record<string, string[]>): Record<string, string> {
    const mapping: Record<string, string> = {};
    const usedHeaders = new Set<string>();

    // Pass 1: exact normalized match
    for (const [target, list] of Object.entries(synonyms)) {
        const hit = headers.find((h) => !usedHeaders.has(h) && list.includes(normalizeHeader(h)));
        if (hit) {
            mapping[target] = hit;
            usedHeaders.add(hit);
        }
    }

    // Pass 2: prefix or contains match (for headers like "Amount (If..." or "Goods Given to Sunny Bhai / Details")
    for (const [target, list] of Object.entries(synonyms)) {
        if (mapping[target]) continue;
        const hit = headers.find((h) => {
            if (usedHeaders.has(h)) return false;
            const norm = normalizeHeader(h);
            return list.some((syn) => norm.startsWith(syn) || norm.includes(syn));
        });
        if (hit) {
            mapping[target] = hit;
            usedHeaders.add(hit);
        }
    }

    return mapping;
}

const ORDER_SYNONYMS: Record<string, string[]> = {
    orderNumber: ["voucher no", "order no", "order number", "order id", "invoice no", "bill no", "voucher number", "po no"],
    orderDate: ["order date", "date", "bill date", "voucher date", "invoice date", "booking date"],
    customerPhone: ["party mobile", "customer phone", "mobile no", "phone", "mobile", "contact no", "buyer phone", "party phone", "mobile number"],
    customerName: ["party name", "customer name", "customer", "party", "buyer name", "firm name", "account", "party customer"],
    productNameOrSku: ["item name", "product name", "product", "item", "particulars", "details", "description", "sku", "item code", "product code"],
    quantity: ["qty", "quantity", "pieces", "units", "nos", "packs", "box"],
    unit: ["unit", "uom", "pkg", "measure"],
    price: ["rate", "unit price", "selling price", "item rate", "price", "amount unit", "rate unit"],
    amount: ["amount", "total", "line total", "net amount", "bill amount"],
    discount: ["dis %", "disc %", "discount", "disc", "discount %"],
    taxRate: ["gst %", "tax %", "tax rate", "gst rate", "gst", "tax"],
    status: ["status", "order status", "state"],
    notes: ["notes", "remarks", "comment"],
};

export function previewOrdersTable(store: StandaloneStore, table: ParsedTable) {
    const mapping = detectMapping(table.headers, ORDER_SYNONYMS);
    const customerPhones = new Set(store.customers.map((c) => cleanPhone(c.phone)).filter(Boolean));

    const looksLikeKhata =
        !mapping.customerPhone &&
        !mapping.customerName &&
        !mapping.price &&
        Boolean(mapping.orderDate) &&
        Boolean(mapping.amount);

    const validationResults = table.rows.map((raw, idx) => {
        const orderNumber = mapping.orderNumber ? raw[mapping.orderNumber] || "" : "";
        const orderDate = mapping.orderDate ? parseDateValue(raw[mapping.orderDate]) || raw[mapping.orderDate] || "" : "";
        const customerPhone = mapping.customerPhone ? raw[mapping.customerPhone] || "" : "";
        const customerName = mapping.customerName ? raw[mapping.customerName] || "" : "";
        const productNameOrSku = mapping.productNameOrSku ? raw[mapping.productNameOrSku] || "" : "";
        const quantity = mapping.quantity ? Math.max(1, parseNumber(raw[mapping.quantity])) : 1;
        const rawRate = mapping.price ? parseNumber(raw[mapping.price]) : 0;
        const rawAmount = mapping.amount ? parseNumber(raw[mapping.amount]) : 0;
        const price = rawRate > 0 ? rawRate : rawAmount > 0 ? Math.round((rawAmount / quantity) * 100) / 100 : 0;
        const unit = mapping.unit ? raw[mapping.unit] || "Pcs" : "Pcs";
        const discount = mapping.discount ? parseNumber(raw[mapping.discount]) : 0;
        const taxRate = mapping.taxRate ? parseNumber(raw[mapping.taxRate]) : 0;
        const status = (mapping.status ? raw[mapping.status] : "CONFIRMED") || "CONFIRMED";
        const notes = mapping.notes ? raw[mapping.notes] || "" : "";

        const errors: { field: string; message: string }[] = [];
        if (!customerPhone.trim() && !customerName.trim()) {
            errors.push({
                field: "customerPhone",
                message: looksLikeKhata
                    ? "Missing Party Name / Phone (this looks like a Customer Khata sheet — use Customers → Import Khata)"
                    : "Customer phone or party name is required",
            });
        }
        if (!productNameOrSku.trim()) {
            errors.push({ field: "productNameOrSku", message: "Item / product description is required" });
        }

        const cleanedPhone = cleanPhone(customerPhone);
        return {
            rowIndex: idx + 1,
            data: {
                orderNumber,
                orderDate,
                customerPhone,
                customerName,
                productNameOrSku,
                quantity,
                unit,
                price,
                discount,
                taxRate,
                status: status.toUpperCase(),
                notes,
            },
            isValid: errors.length === 0,
            isExisting: Boolean(cleanedPhone && customerPhones.has(cleanedPhone)),
            errors,
            warnings: [],
        };
    });

    return {
        rawHeaders: table.headers,
        availableHeaders: table.headers,
        mapping,
        detectedMapping: mapping,
        rows: validationResults,
        validationResults,
        totalRows: table.rows.length,
        validCount: validationResults.filter((r) => r.isValid).length,
        invalidCount: validationResults.filter((r) => !r.isValid).length,
        detectedFormat: looksLikeKhata ? "KHATA" : "ORDERS",
    };
}

export function executeOrdersImport(
    store: StandaloneStore,
    rows: Array<Record<string, unknown>>,
    options?: { autoCreateCustomers?: boolean }
) {
    const groups = new Map<string, Array<Record<string, unknown>>>();

    rows.forEach((row, idx) => {
        const phone = String(row.customerPhone || "").trim();
        const name = String(row.customerName || "").trim();
        const prod = String(row.productNameOrSku || "").trim();
        if ((!phone && !name) || !prod) return;

        const orderNo = String(row.orderNumber || "").trim();
        const dateKey = String(row.orderDate || "").slice(0, 10) || new Date().toISOString().split("T")[0];
        const groupKey = orderNo || `AUTO-${cleanPhone(phone) || name.toLowerCase()}-${dateKey}-${idx}`;
        const list = groups.get(groupKey) || [];
        list.push(row);
        groups.set(groupKey, list);
    });

    let createdOrders = 0;
    for (const [groupKey, groupRows] of groups.entries()) {
        const first = groupRows[0];
        const rawPhone = String(first.customerPhone || "").trim();
        const cleaned = cleanPhone(rawPhone);
        const rawName = String(first.customerName || "").trim();

        let customer =
            (cleaned ? store.customers.find((c) => cleanPhone(c.phone) === cleaned) : undefined) ??
            (rawName ? store.customers.find((c) => c.name.toLowerCase() === rawName.toLowerCase()) : undefined);

        if (!customer && options?.autoCreateCustomers !== false) {
            customer = {
                id: `cust-${crypto.randomBytes(4).toString("hex")}`,
                name: rawName || `Customer ${rawPhone}`,
                phone: rawPhone || undefined,
                type: "RETAILER",
                status: "ACTIVE",
                isActive: true,
                creditLimit: 50000,
                outstandingAmount: 0,
                paymentScore: 85,
                totalOrders: 0,
                createdAt: new Date().toISOString(),
            };
            store.customers.unshift(customer);
        }
        if (!customer) continue;

        let subtotal = 0;
        let taxAmount = 0;
        const builtItems: StoredOrderItem[] = groupRows.map((it, idx) => {
            const label = String(it.productNameOrSku || "Item");
            const prod = store.products.find(
                (p) => p.sku.toLowerCase() === label.toLowerCase() || p.name.toLowerCase() === label.toLowerCase()
            );
            const qty = Math.max(1, Number(it.quantity || 1));
            const price = Number(it.price ?? prod?.sellingPrice ?? 0);
            const discount = Number(it.discount || 0);
            const taxRate = Number(it.taxRate ?? prod?.gstRate ?? 0);
            const lineBase = Math.max(0, price * qty - discount);
            const lineTax = Math.round(lineBase * (taxRate / 100) * 100) / 100;
            const lineTotal = Math.round((lineBase + lineTax) * 100) / 100;
            subtotal += lineBase;
            taxAmount += lineTax;
            if (prod) {
                prod.totalQuantity = Math.max(0, prod.totalQuantity - qty);
            }
            return {
                id: `oi-${Date.now()}-${idx}`,
                productId: prod?.id || "",
                productName: prod?.name || label,
                sku: prod?.sku,
                quantity: qty,
                unit: String(it.unit || prod?.unit || "Pcs"),
                price,
                unitPrice: price,
                discount,
                taxRate,
                taxAmount: lineTax,
                totalAmount: lineTotal,
                total: lineTotal,
                product: prod ? { id: prod.id, name: prod.name, sku: prod.sku, unit: prod.unit } : undefined,
            };
        });

        const netAmount = Math.round((subtotal + taxAmount) * 100) / 100;
        const seq = store.sequences.order++;
        const orderNumber = groupKey.startsWith("AUTO-")
            ? `ORD-2026-${String(seq).padStart(4, "0")}`
            : groupKey;
        const parsedDate = parseDateValue(first.orderDate);
        const createdAt = parsedDate ? `${parsedDate}T10:00:00.000Z` : new Date().toISOString();

        const order = {
            id: `ord-${crypto.randomBytes(4).toString("hex")}`,
            orderNumber,
            orderType: "B2B",
            status: String(first.status || "CONFIRMED").toUpperCase(),
            paymentStatus: "UNPAID",
            source: "IMPORT",
            customerId: customer.id,
            customer: { id: customer.id, name: customer.name, phone: customer.phone, gstin: customer.gstin, city: customer.city },
            warehouseId: store.warehouses[0]?.id,
            subtotal,
            taxAmount,
            discountAmount: 0,
            netAmount,
            totalAmount: netAmount,
            paidAmount: 0,
            notes: first.notes ? String(first.notes) : undefined,
            items: builtItems,
            createdAt,
            updatedAt: createdAt,
        };
        store.orders.unshift(order);
        customer.outstandingAmount = Math.round((customer.outstandingAmount + netAmount) * 100) / 100;
        customer.totalOrders += 1;

        const invSeq = store.sequences.invoice++;
        const invNum = `INV-2026-${String(invSeq).padStart(4, "0")}`;
        store.invoices.unshift({
            id: `inv-${crypto.randomBytes(4).toString("hex")}`,
            invoiceNumber: invNum,
            orderId: order.id,
            orderNumber,
            customerId: customer.id,
            customer: { id: customer.id, name: customer.name, phone: customer.phone, gstin: customer.gstin, city: customer.city, state: customer.state },
            status: "ISSUED",
            subtotal,
            taxAmount,
            netAmount,
            totalAmount: netAmount,
            paidAmount: 0,
            balanceAmount: netAmount,
            dueDate: new Date(Date.now() + 15 * 86400_000).toISOString(),
            items: builtItems,
            createdAt,
        });
        store.transactions.unshift({
            id: `tx-${crypto.randomBytes(4).toString("hex")}`,
            customerId: customer.id,
            type: "INVOICE",
            amount: netAmount,
            direction: "DEBIT",
            date: createdAt.split("T")[0],
            reference: invNum,
            description: `Imported Order ${orderNumber}`,
            createdAt,
        });
        createdOrders++;
    }

    return {
        createdCount: createdOrders,
        createdOrders,
        updatedCount: 0,
        skippedCount: Math.max(0, rows.length - createdOrders),
    };
}

const KHATA_SYNONYMS: Record<string, string[]> = {
    date: ["date", "transaction date", "tx date", "entry date", "dt", "bill date", "invoice date"],
    description: ["goods given", "particulars", "description", "items", "item details", "details", "narration", "product"],
    saleAmount: ["amount", "sale amount", "sale", "goods given amount", "debit", "dr", "bill amount", "invoice amount"],
    returnedAmount: ["returned", "return", "return amount", "goods returned", "credit note", "cr note", "sales return"],
    paymentReceivedAmount: ["payment received", "payment", "paid", "credit", "cr", "amount received", "received"],
    reference: ["reference", "ref", "bill no", "invoice no", "receipt no", "voucher no"],
    notes: ["notes", "remarks", "comment"],
};

export function previewKhataTable(store: StandaloneStore, customerId: string, table: ParsedTable) {
    const customer = store.customers.find((c) => c.id === customerId);
    const startingBalance = Number(customer?.outstandingAmount || 0);
    const mapping = detectMapping(table.headers, KHATA_SYNONYMS);

    let running = startingBalance;
    let lastValidDate = "";

    const validationResults = table.rows.map((raw, idx) => {
        const rawDateStr = mapping.date ? raw[mapping.date] || "" : "";
        let parsedDate = parseDateValue(rawDateStr) || "";
        const warnings: { field: string; message: string }[] = [];
        if (parsedDate) {
            lastValidDate = parsedDate;
        } else if (!rawDateStr.trim() && lastValidDate) {
            parsedDate = lastValidDate;
            warnings.push({ field: "date", message: `Inherited date ${lastValidDate} from previous row` });
        }

        const description = mapping.description ? raw[mapping.description] || "" : "";
        const saleAmount = mapping.saleAmount ? parseNumber(raw[mapping.saleAmount]) : 0;
        const returnedAmount = mapping.returnedAmount ? parseNumber(raw[mapping.returnedAmount]) : 0;
        const paymentReceivedAmount = mapping.paymentReceivedAmount ? parseNumber(raw[mapping.paymentReceivedAmount]) : 0;
        const reference = mapping.reference ? raw[mapping.reference] || "" : "";
        const notes = mapping.notes ? raw[mapping.notes] || "" : "";

        const errors: { field: string; message: string }[] = [];
        if (!parsedDate) {
            errors.push({ field: "date", message: "Valid date is required" });
        }
        if (saleAmount <= 0 && returnedAmount <= 0 && paymentReceivedAmount <= 0) {
            errors.push({ field: "amount", message: "Row must have a non-zero Amount, Returned, or Payment" });
        }

        running = Math.round((running + saleAmount - returnedAmount - paymentReceivedAmount) * 100) / 100;
        const txType =
            saleAmount > 0 && returnedAmount === 0 && paymentReceivedAmount === 0
                ? "SALE"
                : returnedAmount > 0 && saleAmount === 0
                  ? "RETURN"
                  : paymentReceivedAmount > 0 && saleAmount === 0
                    ? "PAYMENT"
                    : errors.length > 0
                      ? "INVALID"
                      : "MIXED";

        return {
            rowIndex: idx + 1,
            data: {
                date: parsedDate || rawDateStr,
                description,
                saleAmount,
                returnedAmount,
                paymentReceivedAmount,
                reference,
                notes,
            },
            isValid: errors.length === 0,
            txType,
            effectiveAmount: Math.max(saleAmount, returnedAmount, paymentReceivedAmount),
            projectedRunningBalance: running,
            errors,
            warnings,
        };
    });

    return {
        rawHeaders: table.headers,
        availableHeaders: table.headers,
        mapping,
        validationResults,
        startingBalance,
        projectedBalance: running,
        totalRows: table.rows.length,
        validCount: validationResults.filter((r) => r.isValid).length,
        invalidCount: validationResults.filter((r) => !r.isValid).length,
    };
}

export function executeKhataImport(
    store: StandaloneStore,
    customerId: string,
    rows: Array<Record<string, unknown>>
) {
    const customer = store.customers.find((c) => c.id === customerId);
    if (!customer) return null;

    let imported = 0;
    for (const row of rows) {
        const date = String(row.date || new Date().toISOString().split("T")[0]).slice(0, 10);
        const description = String(row.description || "Imported Statement Entry").trim();
        const sale = parseNumber(row.saleAmount);
        const ret = parseNumber(row.returnedAmount);
        const pay = parseNumber(row.paymentReceivedAmount);
        const ref = row.reference ? String(row.reference) : undefined;

        if (sale > 0) {
            store.transactions.unshift({
                id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                customerId,
                type: "INVOICE",
                amount: sale,
                direction: "DEBIT",
                date,
                reference: ref,
                description,
                createdAt: new Date().toISOString(),
            });
            customer.outstandingAmount = Math.round((customer.outstandingAmount + sale) * 100) / 100;
            imported++;
        }
        if (ret > 0) {
            store.transactions.unshift({
                id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                customerId,
                type: "CREDIT_NOTE",
                amount: ret,
                direction: "CREDIT",
                date,
                reference: ref,
                description,
                createdAt: new Date().toISOString(),
            });
            customer.outstandingAmount = Math.round((customer.outstandingAmount - ret) * 100) / 100;
            imported++;
        }
        if (pay > 0) {
            store.transactions.unshift({
                id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                customerId,
                type: "PAYMENT",
                amount: pay,
                direction: "CREDIT",
                date,
                reference: ref,
                description: description || "Payment Received",
                createdAt: new Date().toISOString(),
            });
            customer.outstandingAmount = Math.round((customer.outstandingAmount - pay) * 100) / 100;
            imported++;
        }
    }

    return { importedTransactionsCount: imported, totalProcessed: rows.length };
}

const CUSTOMER_SYNONYMS: Record<string, string[]> = {
    name: ["party name", "customer name", "name", "firm name", "shop name", "account name"],
    phone: ["mobile no", "mobile", "phone", "contact no", "phone number", "whatsapp"],
    type: ["type", "customer type", "category"],
    city: ["city", "station", "town", "place"],
    state: ["state"],
    gstNumber: ["gstin", "gst no", "gst number", "gst"],
    openingBalance: ["opening balance", "op bal", "opening bal", "balance", "outstanding"],
    creditLimit: ["credit limit", "cr limit", "limit"],
};

export function previewCustomersTable(store: StandaloneStore, table: ParsedTable) {
    const mapping = detectMapping(table.headers, CUSTOMER_SYNONYMS);
    const existingPhones = new Set(store.customers.map((c) => cleanPhone(c.phone)).filter(Boolean));

    const validationResults = table.rows.map((raw, idx) => {
        const name = mapping.name ? raw[mapping.name] || "" : "";
        const phone = mapping.phone ? raw[mapping.phone] || "" : "";
        const type = (mapping.type ? raw[mapping.type] : "RETAILER").toUpperCase() || "RETAILER";
        const city = mapping.city ? raw[mapping.city] || "" : "";
        const state = mapping.state ? raw[mapping.state] || "" : "";
        const gstNumber = mapping.gstNumber ? (raw[mapping.gstNumber] || "").toUpperCase() : "";
        const openingBalance = mapping.openingBalance ? parseNumber(raw[mapping.openingBalance]) : 0;
        const creditLimit = mapping.creditLimit ? parseNumber(raw[mapping.creditLimit]) || 50000 : 50000;

        const errors: { field: string; message: string }[] = [];
        if (!name.trim()) {
            errors.push({ field: "name", message: "Customer Name is required" });
        }
        const cleaned = cleanPhone(phone);
        return {
            rowIndex: idx + 1,
            data: { name, phone, type, city, state, gstNumber, openingBalance, creditLimit },
            isValid: errors.length === 0,
            isExisting: Boolean(cleaned && existingPhones.has(cleaned)),
            errors,
            warnings: [],
        };
    });

    return {
        rawHeaders: table.headers,
        availableHeaders: table.headers,
        mapping,
        detectedMapping: mapping,
        rows: validationResults,
        validationResults,
        totalRows: table.rows.length,
    };
}

export function executeCustomersImport(store: StandaloneStore, rows: Array<Record<string, unknown>>) {
    let createdCount = 0;
    let updatedCount = 0;
    for (const row of rows) {
        const name = String(row.name || "").trim();
        if (!name) continue;
        const phone = row.phone ? String(row.phone).trim() : undefined;
        const cleaned = cleanPhone(phone);
        const existing =
            (cleaned ? store.customers.find((c) => cleanPhone(c.phone) === cleaned) : undefined) ??
            store.customers.find((c) => c.name.toLowerCase() === name.toLowerCase());

        if (existing) {
            existing.name = name;
            if (phone) existing.phone = phone;
            if (row.city) existing.city = String(row.city);
            if (row.state) existing.state = String(row.state);
            if (row.gstNumber) {
                existing.gstNumber = String(row.gstNumber);
                existing.gstin = String(row.gstNumber);
            }
            updatedCount++;
        } else {
            store.customers.unshift({
                id: `cust-${crypto.randomBytes(4).toString("hex")}`,
                name,
                phone,
                type: String(row.type || "RETAILER"),
                status: "ACTIVE",
                isActive: true,
                city: row.city ? String(row.city) : undefined,
                state: row.state ? String(row.state) : undefined,
                gstNumber: row.gstNumber ? String(row.gstNumber) : undefined,
                gstin: row.gstNumber ? String(row.gstNumber) : undefined,
                creditLimit: Number(row.creditLimit || 50000),
                outstandingAmount: Number(row.openingBalance || 0),
                paymentScore: 85,
                totalOrders: 0,
                createdAt: new Date().toISOString(),
            });
            createdCount++;
        }
    }
    return { createdCount, updatedCount, created: createdCount };
}

const PRODUCT_SYNONYMS: Record<string, string[]> = {
    name: ["product name", "item name", "name", "item", "product"],
    sku: ["sku", "item code", "product code", "code"],
    category: ["category", "group"],
    brand: ["brand", "company"],
    unit: ["unit", "uom"],
    sellingPrice: ["selling price", "sale price", "rate", "price"],
    purchasePrice: ["purchase price", "cost price", "cost", "buy price"],
    mrp: ["mrp", "max retail price"],
    gstRate: ["gst rate", "gst %", "gst", "tax %", "tax rate"],
    totalQuantity: ["stock", "opening stock", "qty", "quantity"],
};

export function previewProductsTable(store: StandaloneStore, table: ParsedTable) {
    const mapping = detectMapping(table.headers, PRODUCT_SYNONYMS);
    const existingSkus = new Set(store.products.map((p) => p.sku.toLowerCase()));

    const validationResults = table.rows.map((raw, idx) => {
        const name = mapping.name ? raw[mapping.name] || "" : "";
        const sku = mapping.sku ? raw[mapping.sku] || "" : `SKU-${idx + 1}`;
        const sellingPrice = mapping.sellingPrice ? parseNumber(raw[mapping.sellingPrice]) : 0;
        const purchasePrice = mapping.purchasePrice ? parseNumber(raw[mapping.purchasePrice]) : sellingPrice;
        const mrp = mapping.mrp ? parseNumber(raw[mapping.mrp]) || sellingPrice : sellingPrice;
        const gstRate = mapping.gstRate ? parseNumber(raw[mapping.gstRate]) : 0;
        const totalQuantity = mapping.totalQuantity ? parseNumber(raw[mapping.totalQuantity]) : 0;

        const errors: { field: string; message: string }[] = [];
        if (!name.trim()) {
            errors.push({ field: "name", message: "Product Name is required" });
        }

        return {
            rowIndex: idx + 1,
            data: {
                name,
                sku,
                category: mapping.category ? raw[mapping.category] || "General" : "General",
                brand: mapping.brand ? raw[mapping.brand] || "" : "",
                unit: mapping.unit ? raw[mapping.unit] || "Pcs" : "Pcs",
                sellingPrice,
                purchasePrice,
                mrp,
                gstRate,
                totalQuantity,
            },
            isValid: errors.length === 0,
            isExisting: existingSkus.has(sku.toLowerCase()),
            errors,
            warnings: [],
        };
    });

    return {
        rawHeaders: table.headers,
        availableHeaders: table.headers,
        mapping,
        validationResults,
        totalRows: table.rows.length,
    };
}

export function executeProductsImport(store: StandaloneStore, rows: Array<Record<string, unknown>>) {
    let created = 0;
    for (const row of rows) {
        const name = String(row.name || "").trim();
        if (!name) continue;
        const sku = String(row.sku || `SKU-${store.products.length + 1}`).trim();
        store.products.unshift({
            id: `prod-${crypto.randomBytes(4).toString("hex")}`,
            sku,
            name,
            category: row.category ? String(row.category) : "General",
            brand: row.brand ? String(row.brand) : "",
            unit: String(row.unit || "Pcs"),
            purchasePrice: Number(row.purchasePrice || 0),
            sellingPrice: Number(row.sellingPrice || 0),
            mrp: Number(row.mrp || row.sellingPrice || 0),
            gstRate: Number(row.gstRate || 0),
            minStockLevel: 10,
            totalQuantity: Number(row.totalQuantity || 0),
            isActive: true,
            isDraft: false,
            createdAt: new Date().toISOString(),
        });
        created++;
    }
    return { created, createdCount: created };
}
