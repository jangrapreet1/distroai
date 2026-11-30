import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
    getStandaloneStore,
    persistStandaloneStore,
    resolveStoreFilePath,
    issueTokenPair,
    findUserByToken,
    computeCustomerPaymentScore,
    computeDashboardData,
    recalculateCustomerBalance,
    buildCustomerLedger,
    buildCustomerStatement,
    recordLedgerAuditLog,
    recalculateSupplierBalance,
    buildSupplierStatement,
    type StoredOrderItem,
    type StoredInvoice,
    type StoredProduct,
    type StoredUser,
    type StoredOrg,
    type StoredTransaction,
    type StandaloneStore,
} from "@/lib/server/standalone-store";
import {
    buildStatementPdfBuffer,
    buildInvoicePdfBuffer,
    buildSupplierStatementPdfBuffer,
    type InvoicePdfCustomOptions,
} from "@/lib/server/standalone-pdf";
import {
    formatGeminiError,
    isGeminiConfigured,
    streamGeminiCopilotResponse,
} from "@/lib/server/ai-copilot";
import { computeAgingReport, computePnLReport } from "@/lib/server/standalone-reports";
import { proxyToUpstream } from "@/lib/server/upstream-proxy";
import {
    isBinarySpreadsheet,
    parseCsvBufferToTable,
    previewOrdersTable,
    executeOrdersImport,
    previewKhataTable,
    executeKhataImport,
    previewCustomersTable,
    executeCustomersImport,
    previewProductsTable,
    executeProductsImport,
} from "@/lib/server/standalone-import";

export const dynamic = "force-dynamic";

const DEFAULT_VAPID_PUBLIC_KEY =
    "BPlNUHZjrKP9m2v4ygVQoZXagv0ncFx727q-V1Ozl8pA1CM2saDoQN0YqVEU-DOAt6w-QQ_AIGZHqoJjLemniD0";

function ok(data: unknown, status = 200) {
    return NextResponse.json({ success: true, data }, { status });
}

function fail(message: string, status = 400, code?: string) {
    const statusCodes: Record<number, string> = {
        400: "VALIDATION_ERROR",
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        409: "CONFLICT",
        422: "UNPROCESSABLE",
        500: "INTERNAL_SERVER_ERROR",
    };
    const errCode = code ?? statusCodes[status] ?? "ERROR";
    return NextResponse.json(
        { success: false, message, error: { code: errCode, message } },
        { status }
    );
}

function attachAuthCookie(res: NextResponse, req: NextRequest, accessToken: string) {
    const proto = req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "");
    const isHttps = proto === "https";
    res.cookies.set("accessToken", accessToken, {
        path: "/",
        maxAge: 2592000,
        sameSite: isHttps ? "none" : "lax",
        secure: isHttps,
        httpOnly: false,
    });
    return res;
}

async function readJson(req: NextRequest): Promise<Record<string, unknown>> {
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
        try {
            const fd = await req.formData();
            const out: Record<string, unknown> = {};
            fd.forEach((v, k) => {
                out[k] = typeof v === "string" ? v : { name: v.name, size: v.size, type: v.type };
            });
            return out;
        } catch {
            return {};
        }
    }
    try {
        return (await req.json()) as Record<string, unknown>;
    } catch {
        return {};
    }
}

function sanitizeUser(user: StoredUser) {
    return {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        phone: user.phone,
        isActive: user.isActive,
    };
}

function sanitizeOrg(org: StoredOrg) {
    return {
        id: org.id,
        name: org.name,
        plan: org.plan,
        businessType: org.businessType,
        sector: org.sector,
        gstNumber: org.gstNumber,
        phone: org.phone,
        city: org.city,
        state: org.state,
        address: org.address,
        slug: org.slug,
    };
}

const MAX_IMAGE_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const EXTENSION_MIME_MAP: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    avif: "image/avif",
};

function getUploadsDir(): string {
    return path.join(path.dirname(resolveStoreFilePath()), "uploads");
}

function detectAllowedImageFormat(buf: Uint8Array): { ext: string; mime: string } | null {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return { ext: "jpg", mime: "image/jpeg" };
    }
    if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        return { ext: "png", mime: "image/png" };
    }
    if (
        buf.length >= 12 &&
        buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
        buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
        return { ext: "webp", mime: "image/webp" };
    }
    if (buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
        const brand = String.fromCharCode(buf[8], buf[9], buf[10], buf[11]);
        if (brand === "avif" || brand === "avis") {
            return { ext: "avif", mime: "image/avif" };
        }
    }
    return null;
}

async function extractUploadedTable(
    req: NextRequest
): Promise<{ ok: false; error: NextResponse } | { ok: true; table: ReturnType<typeof parseCsvBufferToTable> }> {
    const formData = await req.formData().catch(() => null);
    const file = formData?.get("file");
    if (!file || typeof file === "string") {
        return { ok: false, error: fail("Please upload a CSV or spreadsheet file.", 400) };
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    if (isBinarySpreadsheet(buf, file.name)) {
        return {
            ok: false,
            error: fail(
                "Binary .xlsx/.xls spreadsheets require the backend API server (API_INTERNAL_URL). Save/export your sheet as .csv to import in standalone mode.",
                400,
            ),
        };
    }
    const text = new TextDecoder("utf-8").decode(buf);
    const table = parseCsvBufferToTable(text);
    if (table.rows.length === 0) {
        return { ok: false, error: fail("The uploaded file contains no data rows.", 400) };
    }
    return { ok: true, table };
}

async function handleStandaloneRequest(
    req: NextRequest,
    segments: string[],
    store: StandaloneStore,
): Promise<NextResponse> {
    const method = req.method.toUpperCase();
    const url = req.nextUrl;
    const authHeader = req.headers.get("authorization");

    // Strip leading "v1" if present
    const p = segments[0] === "v1" ? segments.slice(1) : segments;
    const resource = p[0] ?? "";
    const sub1 = p[1] ?? "";
    const sub2 = p[2] ?? "";
    const sub3 = p[3] ?? "";
    const sub4 = p[4] ?? "";

    // ── CSV / SPREADSHEET IMPORTS ──
    if (resource === "orders" && sub1 === "import") {
        if (sub2 === "preview" && method === "POST") {
            const parsed = await extractUploadedTable(req);
            if (!parsed.ok) return parsed.error;
            return ok(previewOrdersTable(store, parsed.table));
        }
        if (sub2 === "execute" && method === "POST") {
            const body = await readJson(req);
            const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
            return ok(executeOrdersImport(store, rows, body.options as { autoCreateCustomers?: boolean } | undefined));
        }
        if (sub2 === "template" && method === "GET") {
            return fail(
                "Sample .xlsx downloads require the backend API server. Upload a .csv with columns: Order No, Order Date, Party Name, Party Phone, Item Name, Qty, Rate.",
                400,
            );
        }
    }

    if (resource === "customers" && sub1 === "import") {
        if (sub2 === "preview" && method === "POST") {
            const parsed = await extractUploadedTable(req);
            if (!parsed.ok) return parsed.error;
            return ok(previewCustomersTable(store, parsed.table));
        }
        if (sub2 === "execute" && method === "POST") {
            const body = await readJson(req);
            const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
            return ok(executeCustomersImport(store, rows));
        }
        if (sub2 === "template" && method === "GET") {
            return fail(
                "Sample .xlsx downloads require the backend API server. Upload a .csv with columns: Party Name, Mobile No, City, State, GSTIN, Opening Balance.",
                400,
            );
        }
    }

    if (resource === "customers" && sub2 === "transactions" && sub3 === "import") {
        if (sub4 === "preview" && method === "POST") {
            const parsed = await extractUploadedTable(req);
            if (!parsed.ok) return parsed.error;
            return ok(previewKhataTable(store, sub1, parsed.table));
        }
        if (sub4 === "execute" && method === "POST") {
            const body = await readJson(req);
            const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
            const res = executeKhataImport(store, sub1, rows);
            return res ? ok(res) : fail("Customer not found", 404);
        }
        if (sub4 === "template" && method === "GET") {
            return fail(
                "Sample .xlsx downloads require the backend API server. Upload a .csv with columns: Date, Details, Amount, Returned, Payment Received.",
                400,
            );
        }
    }

    if (resource === "products" && sub1 === "import") {
        if (sub2 === "preview" && method === "POST") {
            const parsed = await extractUploadedTable(req);
            if (!parsed.ok) return parsed.error;
            return ok(previewProductsTable(store, parsed.table));
        }
        if (sub2 === "execute" && method === "POST") {
            const body = await readJson(req);
            const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
            return ok(executeProductsImport(store, rows));
        }
        if (sub2 === "template" && method === "GET") {
            return fail(
                "Sample .xlsx downloads require the backend API server. Upload a .csv with columns: Product Name, SKU, Unit, Selling Price, Purchase Price, MRP, GST %, Stock.",
                400,
            );
        }
    }

    // ── HEALTH ──
    if (resource === "health") {
        return ok({
            status: "ok",
            mode: "standalone",
            persistence: process.env.DISTROAI_DISABLE_DISK_PERSIST === "true" ? "memory" : "disk",
            aiEngine: isGeminiConfigured() ? "gemini-4-hydrogen" : "gemini-unconfigured",
        });
    }

    // ── SSE STREAM (/api/v1/events/stream) ──
    if (resource === "events" && sub1 === "stream") {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(encoder.encode(": connected\n\n"));
            },
        });
        return new NextResponse(stream, {
            status: 200,
            headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache, no-transform",
                Connection: "keep-alive",
            },
        });
    }

    // ── AUTH (/api/v1/auth/*) ──
    if (resource === "auth") {
        if (sub1 === "register" && method === "POST") {
            const body = await readJson(req);
            const email = String(body.email || "").trim().toLowerCase();
            const password = String(body.password || "");
            const firstName = String(body.firstName || "Owner").trim();
            const lastName = body.lastName ? String(body.lastName).trim() : undefined;
            const orgName = String(body.orgName || `${firstName}'s Distribution`).trim();

            if (!email || !password) {
                return fail("Email and password are required", 400);
            }
            if (store.users.has(email)) {
                return fail("An account with this email already exists. Please sign in.", 409);
            }

            const orgId = `org-${crypto.randomBytes(4).toString("hex")}`;
            const newOrg: StoredOrg = {
                id: orgId,
                name: orgName,
                plan: "TRIAL",
                businessType: body.businessType ? String(body.businessType) : "Distributor",
                sector: body.sector ? String(body.sector) : "FMCG",
                gstNumber: body.gstNumber ? String(body.gstNumber) : undefined,
                phone: body.phone ? String(body.phone) : undefined,
                city: body.city ? String(body.city) : undefined,
                state: body.state ? String(body.state) : undefined,
                slug: orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || orgId,
                settings: {
                    invoicePrefix: "INV",
                    orderPrefix: "ORD",
                    currency: "INR",
                    defaultCreditDays: 15,
                    portalEnabled: true,
                },
            };
            const newUser: StoredUser = {
                id: `user-${crypto.randomBytes(4).toString("hex")}`,
                email,
                password,
                firstName,
                lastName,
                role: "OWNER",
                phone: body.phone ? String(body.phone) : undefined,
                isActive: true,
                orgId,
                createdAt: new Date().toISOString(),
            };
            store.orgs.set(orgId, newOrg);
            store.users.set(email, newUser);
            const tokens = issueTokenPair(store, newUser);

            const res = ok(
                {
                    user: sanitizeUser(newUser),
                    org: sanitizeOrg(newOrg),
                    ...tokens,
                },
                201
            );
            return attachAuthCookie(res, req, tokens.accessToken);
        }

        if (sub1 === "login" && method === "POST") {
            const body = await readJson(req);
            const email = String(body.email || "").trim().toLowerCase();
            const password = String(body.password || "");
            if (!email || !password) {
                return fail("Email and password are required", 400);
            }
            const user = store.users.get(email);
            if (!user || user.password !== password) {
                return fail("Invalid email or password. Try demo@distroai.in / Password123! or create a new account.", 401);
            }
            const org = store.orgs.get(user.orgId) ?? Array.from(store.orgs.values())[0];
            const tokens = issueTokenPair(store, user);
            const res = ok({
                user: sanitizeUser(user),
                org: sanitizeOrg(org),
                ...tokens,
            });
            return attachAuthCookie(res, req, tokens.accessToken);
        }

        if (sub1 === "refresh" && method === "POST") {
            const body = await readJson(req);
            const refreshToken = String(body.refreshToken || "");
            for (const [oldAccess, meta] of store.tokens.entries()) {
                if (meta.refreshToken === refreshToken) {
                    const user = Array.from(store.users.values()).find((u) => u.id === meta.userId);
                    if (user) {
                        store.tokens.delete(oldAccess);
                        return ok(issueTokenPair(store, user));
                    }
                }
            }
            const { user } = findUserByToken(store, authHeader);
            return ok(issueTokenPair(store, user));
        }

        if (sub1 === "me" && method === "GET") {
            const { user, org } = findUserByToken(store, authHeader);
            return ok({
                ...sanitizeUser(user),
                organization: sanitizeOrg(org),
            });
        }

        if (sub1 === "logout" && method === "POST") {
            const token = authHeader?.replace(/^Bearer\s+/i, "").trim();
            if (token) store.tokens.delete(token);
            return ok({ message: "Logged out successfully" });
        }

        if (sub1 === "forgot-password" && method === "POST") {
            return ok({ message: "If an account exists for that email, password reset instructions have been sent." });
        }

        if (sub1 === "reset-password" && method === "POST") {
            return ok({ message: "Password updated successfully. You may now sign in." });
        }

        if (sub1 === "google") {
            return NextResponse.redirect(new URL("/login", req.url));
        }
    }

    // ── ANALYTICS (/api/v1/analytics/*) ──
    if (resource === "analytics") {
        if (sub1 === "dashboard") {
            return ok(computeDashboardData(store));
        }
        if (sub1 === "sales") {
            const fromParam = url.searchParams.get("from");
            const toParam = url.searchParams.get("to");
            const groupBy = url.searchParams.get("groupBy") || "day";

            const endDate = toParam ? new Date(`${toParam.slice(0, 10)}T23:59:59.999Z`) : new Date();
            const startDate = fromParam
                ? new Date(`${fromParam.slice(0, 10)}T00:00:00.000Z`)
                : new Date(endDate.getTime() - 13 * 86_400_000);

            const fromStr = startDate.toISOString().split("T")[0];
            const toStr = endDate.toISOString().split("T")[0];

            const activeOrders = store.orders.filter((o) => {
                if (o.status === "CANCELLED") return false;
                const day = o.createdAt.slice(0, 10);
                return day >= fromStr && day <= toStr;
            });

            const grouped = new Map<string, { label: string; date: string; revenue: number; orders: number }>();

            if (groupBy === "product" || groupBy === "category") {
                const productById = new Map(store.products.map((p) => [p.id, p]));
                for (const order of activeOrders) {
                    const seenKeys = new Set<string>();
                    for (const item of order.items) {
                        const prod = productById.get(item.productId);
                        const key =
                            groupBy === "category"
                                ? prod?.category || "Other"
                                : item.productName || prod?.name || "Unknown";
                        const cur = grouped.get(key) ?? { label: key, date: key, revenue: 0, orders: 0 };
                        cur.revenue += Number(item.totalAmount ?? item.total ?? 0);
                        if (!seenKeys.has(key)) {
                            cur.orders += 1;
                            seenKeys.add(key);
                        }
                        grouped.set(key, cur);
                    }
                }
            } else if (groupBy === "customer" || groupBy === "region") {
                for (const order of activeOrders) {
                    const key =
                        groupBy === "customer"
                            ? order.customer?.name || "Unknown"
                            : order.customer?.city || "Unknown";
                    const cur = grouped.get(key) ?? { label: key, date: key, revenue: 0, orders: 0 };
                    cur.revenue += Number(order.netAmount || 0);
                    cur.orders += 1;
                    grouped.set(key, cur);
                }
            } else {
                for (const order of activeOrders) {
                    let key = order.createdAt.slice(0, 10);
                    if (groupBy === "week") {
                        const d = new Date(order.createdAt);
                        d.setDate(d.getDate() - d.getDay());
                        key = d.toISOString().split("T")[0];
                    } else if (groupBy === "month") {
                        key = order.createdAt.slice(0, 7);
                    }
                    const cur = grouped.get(key) ?? { label: key, date: key, revenue: 0, orders: 0 };
                    cur.revenue += Number(order.netAmount || 0);
                    cur.orders += 1;
                    grouped.set(key, cur);
                }

                if (groupBy === "day") {
                    const cursor = new Date(`${fromStr}T00:00:00.000Z`);
                    const limit = new Date(`${toStr}T00:00:00.000Z`);
                    let guard = 0;
                    while (cursor <= limit && guard < 366) {
                        const dateStr = cursor.toISOString().split("T")[0];
                        if (!grouped.has(dateStr)) {
                            grouped.set(dateStr, { label: dateStr, date: dateStr, revenue: 0, orders: 0 });
                        }
                        cursor.setUTCDate(cursor.getUTCDate() + 1);
                        guard += 1;
                    }
                }
            }

            let series = Array.from(grouped.values());
            if (groupBy === "day" || groupBy === "week" || groupBy === "month") {
                series = series.sort((a, b) => a.label.localeCompare(b.label));
            } else {
                series = series.sort((a, b) => b.revenue - a.revenue).slice(0, 10);
            }

            const totalRevenue = series.reduce((s, r) => s + r.revenue, 0);
            return ok({ series, data: series, totalRevenue, total: totalRevenue });
        }
        return ok({ summary: {}, items: [], series: [] });
    }

    // ── CUSTOMERS (/api/v1/customers/*) ──
    if (resource === "customers") {
        if (!sub1 && method === "GET") {
            for (const c of store.customers) {
                if (store.transactions.some((t) => t.customerId === c.id)) {
                    recalculateCustomerBalance(store, c.id);
                } else {
                    c.paymentScore = computeCustomerPaymentScore(store, c);
                }
            }
            const search = (url.searchParams.get("search") || "").trim().toLowerCase();
            const filtered = search
                ? store.customers.filter(
                      (c) =>
                          c.name.toLowerCase().includes(search) ||
                          (c.phone || "").toLowerCase().includes(search) ||
                          (c.gstin || "").toLowerCase().includes(search)
                  )
                : store.customers;
            return ok({ data: filtered, meta: { total: filtered.length, page: 1, limit: 100, totalPages: 1 } });
        }

        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const id = `cust-${crypto.randomBytes(4).toString("hex")}`;
            const created = {
                id,
                name: String(body.name || "New Customer"),
                contactPerson: body.contactPerson ? String(body.contactPerson) : undefined,
                phone: body.phone ? String(body.phone) : undefined,
                whatsappNumber: body.whatsappNumber ? String(body.whatsappNumber) : undefined,
                email: body.email ? String(body.email) : undefined,
                gstNumber: body.gstNumber ? String(body.gstNumber) : undefined,
                gstin: body.gstNumber ? String(body.gstNumber) : body.gstin ? String(body.gstin) : undefined,
                panNumber: body.panNumber ? String(body.panNumber) : undefined,
                type: String(body.type || "RETAILER"),
                status: "ACTIVE",
                isActive: true,
                city: body.city ? String(body.city) : undefined,
                state: body.state ? String(body.state) : undefined,
                fullAddress: body.fullAddress ? String(body.fullAddress) : undefined,
                creditLimit:
                    body.creditLimit !== undefined && body.creditLimit !== ""
                        ? Math.max(0, Number(body.creditLimit) || 0)
                        : 0,
                outstandingAmount: Number(body.openingBalance || 0),
                paymentScore: 85,
                totalOrders: 0,
                createdAt: new Date().toISOString(),
            };
            store.customers.unshift(created);
            if (created.outstandingAmount > 0) {
                store.transactions.push({
                    id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                    customerId: created.id,
                    type: "OPENING_BALANCE",
                    amount: created.outstandingAmount,
                    direction: "DEBIT",
                    date: created.createdAt.split("T")[0],
                    description: "Opening Balance",
                    createdAt: created.createdAt,
                });
            }
            return ok(created, 201);
        }

        const customer = store.customers.find((c) => c.id === sub1);
        if (customer) {
            if (store.transactions.some((t) => t.customerId === customer.id)) {
                recalculateCustomerBalance(store, customer.id);
            } else {
                customer.paymentScore = computeCustomerPaymentScore(store, customer);
            }
        }
        if (sub1 && !sub2) {
            if (!customer) return fail("Customer not found", 404);
            if (method === "GET") {
                const custOrders = store.orders.filter((o) => o.customerId === sub1 && o.status !== "CANCELLED");
                const custPayments = store.payments.filter((p) => p.customerId === sub1);
                const totalRevenue = custOrders.reduce((s, o) => s + Number(o.netAmount || 0), 0);
                const totalPaid = custPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
                return ok({
                    customer: { tier: "BRONZE", ...customer },
                    stats: {
                        totalOrders: custOrders.length,
                        totalRevenue,
                        totalPaid,
                        outstanding: customer.outstandingAmount,
                        avgOrderValue: custOrders.length > 0 ? totalRevenue / custOrders.length : 0,
                    },
                    recentOrders: custOrders.slice(0, 10),
                    paymentSummary: {
                        current: customer.outstandingAmount,
                        overdue30: 0,
                        overdue60: 0,
                        overdue90: 0,
                    },
                    recentPayments: custPayments.slice(0, 10),
                });
            }
            if (method === "PATCH" || method === "PUT") {
                const body = await readJson(req);
                Object.assign(customer, body);
                if (body.gstNumber) customer.gstin = String(body.gstNumber);
                return ok(customer);
            }
            if (method === "DELETE") {
                store.customers = store.customers.filter((c) => c.id !== sub1);
                return ok({ deleted: true });
            }
        }

        if (sub1 && sub2 === "ledger") {
            if (sub3 === "logs") {
                const transactionId = url.searchParams.get("transactionId")?.trim() || "";
                const page = Math.max(1, Number(url.searchParams.get("page") || 1));
                const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 20)));
                const logs = Array.isArray(store.ledgerAuditLogs) ? store.ledgerAuditLogs : [];
                let filtered = logs.filter(
                    (l) => l.customerId === sub1 && (!transactionId || l.entityId === transactionId)
                );
                const loggedEntityIds = new Set(filtered.map((l) => l.entityId));
                // Include prior edited transactions that predate audit logging
                const legacyEditedTxs = store.transactions.filter(
                    (t) =>
                        t.customerId === sub1 &&
                        (!transactionId || t.id === transactionId) &&
                        t.updatedAt &&
                        t.updatedAt !== t.createdAt &&
                        !loggedEntityIds.has(t.id)
                );
                if (legacyEditedTxs.length > 0) {
                    filtered = [
                        ...filtered,
                        ...legacyEditedTxs.map((tx) => ({
                            id: `log-synth-${tx.id}`,
                            customerId: sub1,
                            action: "UPDATE" as const,
                            entityType: "CustomerTransaction",
                            entityId: tx.id,
                            createdAt: tx.updatedAt!,
                            user: { name: "Owner" },
                            summary: `Edited prior to detailed audit tracking (current: ${tx.type} — ₹${Number(tx.amount || 0).toLocaleString("en-IN")})`,
                            changes: [],
                            transactionSnapshot: {
                                date: tx.date,
                                type: tx.type,
                                amount: tx.amount,
                                description: tx.description,
                            },
                        })),
                    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
                }
                const startIdx = (page - 1) * limit;
                const paged = filtered.slice(startIdx, startIdx + limit);
                return ok({ logs: paged, total: filtered.length, page, limit });
            }
            const ledger = buildCustomerLedger(store, sub1, {
                startDate: url.searchParams.get("startDate"),
                endDate: url.searchParams.get("endDate"),
                type: url.searchParams.get("type"),
            });
            return ok({
                customer: customer ?? null,
                openingBalance: ledger.openingBalance,
                closingBalance: ledger.closingBalance,
                totalDebits: ledger.summary.totalGoodsGiven,
                totalCredits: ledger.summary.totalGoodsReturned + ledger.summary.totalPaymentsReceived,
                summary: ledger.summary,
                entries: ledger.entries,
                transactions: ledger.entries,
            });
        }

        if (sub1 && sub2 === "transactions") {
            if (method === "POST") {
                const body = await readJson(req);
                const rawAmount = Number(body.amount || 0);
                const rawType = String(body.type || "SALE").toUpperCase();
                const validType: StoredTransaction["type"] = (
                    ["SALE", "RETURN", "PAYMENT", "ADJUSTMENT", "INVOICE", "CREDIT_NOTE", "DEBIT_NOTE", "OPENING_BALANCE"].includes(
                        rawType
                    )
                        ? rawType
                        : "SALE"
                ) as StoredTransaction["type"];
                const isCredit =
                    validType === "PAYMENT" ||
                    validType === "RETURN" ||
                    validType === "CREDIT_NOTE" ||
                    (validType === "ADJUSTMENT" && rawAmount < 0);
                const amount = Math.abs(rawAmount);
                const tx: StoredTransaction = {
                    id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                    customerId: sub1,
                    type: validType,
                    amount,
                    direction: isCredit ? "CREDIT" : "DEBIT",
                    date: String(body.date || new Date().toISOString().split("T")[0]).slice(0, 10),
                    reference: body.reference ? String(body.reference) : undefined,
                    description: String(body.description || body.notes || validType),
                    paymentMethod: body.paymentMethod ? String(body.paymentMethod) : undefined,
                    notes: body.notes ? String(body.notes) : undefined,
                    createdAt: new Date().toISOString(),
                };
                store.transactions.push(tx);
                const { user: currentUser } = findUserByToken(store, authHeader);
                recordLedgerAuditLog(store, {
                    customerId: sub1,
                    action: "CREATE",
                    transaction: tx,
                    user: currentUser,
                    summary: `Added ${tx.type} entry of ₹${amount.toLocaleString("en-IN")} (${tx.description})`,
                });
                recalculateCustomerBalance(store, sub1);
                return ok(tx, 201);
            }
            if (sub3 && method === "PATCH") {
                const existing = store.transactions.find((t) => t.id === sub3 && t.customerId === sub1);
                if (!existing) return fail("Transaction not found", 404);
                const body = await readJson(req);
                const prevSnapshot = {
                    date: existing.date,
                    type: existing.type,
                    amount: existing.amount,
                    description: existing.description,
                    paymentMethod: existing.paymentMethod ?? "",
                    reference: existing.reference ?? "",
                    notes: existing.notes ?? "",
                };
                if (body.date !== undefined) existing.date = String(body.date).slice(0, 10);
                if (body.type !== undefined) {
                    const nextType = String(body.type).toUpperCase();
                    if (
                        ["SALE", "RETURN", "PAYMENT", "ADJUSTMENT", "INVOICE", "CREDIT_NOTE", "DEBIT_NOTE", "OPENING_BALANCE"].includes(
                            nextType
                        )
                    ) {
                        existing.type = nextType as StoredTransaction["type"];
                    }
                }
                if (body.amount !== undefined) {
                    const rawAmount = Number(body.amount || 0);
                    existing.amount = Math.abs(rawAmount);
                    existing.direction =
                        existing.type === "PAYMENT" ||
                        existing.type === "RETURN" ||
                        existing.type === "CREDIT_NOTE" ||
                        (existing.type === "ADJUSTMENT" && rawAmount < 0)
                            ? "CREDIT"
                            : "DEBIT";
                } else {
                    existing.direction =
                        existing.type === "PAYMENT" || existing.type === "RETURN" || existing.type === "CREDIT_NOTE"
                            ? "CREDIT"
                            : "DEBIT";
                }
                if (body.description !== undefined) existing.description = String(body.description);
                if (body.paymentMethod !== undefined) {
                    existing.paymentMethod = body.paymentMethod ? String(body.paymentMethod) : undefined;
                }
                if (body.reference !== undefined) existing.reference = body.reference ? String(body.reference) : undefined;
                if (body.notes !== undefined) existing.notes = body.notes ? String(body.notes) : undefined;
                existing.updatedAt = new Date().toISOString();

                const diffFields: Array<{ key: keyof typeof prevSnapshot; label: string; nextVal: unknown }> = [
                    { key: "date", label: "Date", nextVal: existing.date },
                    { key: "type", label: "Type", nextVal: existing.type },
                    { key: "amount", label: "Amount", nextVal: existing.amount },
                    { key: "description", label: "Description", nextVal: existing.description },
                    { key: "paymentMethod", label: "Payment Method", nextVal: existing.paymentMethod ?? "" },
                    { key: "reference", label: "Reference", nextVal: existing.reference ?? "" },
                    { key: "notes", label: "Notes", nextVal: existing.notes ?? "" },
                ];
                const changes = diffFields
                    .filter((f) => String(prevSnapshot[f.key] ?? "") !== String(f.nextVal ?? ""))
                    .map((f) => ({
                        field: f.key,
                        label: f.label,
                        oldValue: prevSnapshot[f.key],
                        newValue: f.nextVal,
                        description: `${f.label}: ${prevSnapshot[f.key] || "—"} -> ${f.nextVal || "—"}`,
                    }));
                if (changes.length > 0) {
                    const { user: currentUser } = findUserByToken(store, authHeader);
                    recordLedgerAuditLog(store, {
                        customerId: sub1,
                        action: "UPDATE",
                        transaction: existing,
                        user: currentUser,
                        summary: `Updated ${changes.map((c) => c.label.toLowerCase()).join(", ")}`,
                        changes,
                    });
                }

                recalculateCustomerBalance(store, sub1);
                return ok(existing);
            }
            if (sub3 && method === "DELETE") {
                const target = store.transactions.find((t) => t.id === sub3 && t.customerId === sub1);
                if (!target) return fail("Transaction not found", 404);
                store.transactions = store.transactions.filter((t) => t.id !== sub3);
                if (target.type === "PAYMENT" && target.reference) {
                    store.payments = store.payments.filter(
                        (p) => !(p.customerId === sub1 && p.receiptNumber === target.reference)
                    );
                }
                const { user: currentUser } = findUserByToken(store, authHeader);
                recordLedgerAuditLog(store, {
                    customerId: sub1,
                    action: "DELETE",
                    transaction: target,
                    user: currentUser,
                    summary: `Deleted ${target.type} entry of ₹${Number(target.amount || 0).toLocaleString("en-IN")} (${target.description})`,
                });
                const newBalance = recalculateCustomerBalance(store, sub1);
                return ok({ deleted: true, outstandingAmount: newBalance });
            }
        }

        if (sub1 && sub2 === "credit-score") {
            if (!customer) return fail("Customer not found", 404);
            const score = computeCustomerPaymentScore(store, customer);
            customer.paymentScore = score;
            const band = score >= 80 ? "GREEN" : score >= 60 ? "YELLOW" : score >= 40 ? "ORANGE" : "RED";
            return ok({
                score,
                band,
                explanation: `Payment score of ${score} indicates ${band.toLowerCase()} risk. Outstanding ₹${customer.outstandingAmount.toLocaleString("en-IN")} vs credit limit ₹${customer.creditLimit.toLocaleString("en-IN")}.`,
                recommendation:
                    score < 60
                        ? "Receivables exceed safe credit thresholds or carry aging debt. Request advance/partial settlement before new orders."
                        : "Customer in good standing. Normal credit terms applicable.",
                history: [],
            });
        }

        if (sub1 && sub2 === "activity") {
            return ok({ data: [], meta: { total: 0 } });
        }

        if (sub1 && sub2 === "statement") {
            const { org } = findUserByToken(store, authHeader);
            const statement = buildCustomerStatement(store, org, sub1, {
                startDate: url.searchParams.get("startDate"),
                endDate: url.searchParams.get("endDate"),
            });
            if (!statement) return fail("Customer not found", 404);
            if (sub3 === "pdf") {
                const pdfBuffer = buildStatementPdfBuffer(statement);
                const safeName = (statement.customer.name || "Customer")
                    .replace(/[^a-zA-Z0-9_-]+/g, "-")
                    .replace(/^-|-$/g, "");
                return new NextResponse(new Uint8Array(pdfBuffer), {
                    status: 200,
                    headers: {
                        "Content-Type": "application/pdf",
                        "Content-Disposition": `attachment; filename="RTK-Statement-${safeName || "Customer"}.pdf"`,
                        "Cache-Control": "no-store",
                    },
                });
            }
            return ok(statement);
        }

        if (sub1 && sub2 === "location-request") {
            return ok({ token: `loc-${sub1}`, url: `/locate/loc-${sub1}` });
        }
    }

    // ── PRODUCTS (/api/v1/products/*) ──
    if (resource === "products") {
        if (!sub1 && method === "GET") {
            const search = (url.searchParams.get("search") || "").trim().toLowerCase();
            const filtered = search
                ? store.products.filter(
                      (item) =>
                          item.name.toLowerCase().includes(search) ||
                          item.sku.toLowerCase().includes(search) ||
                          item.category.toLowerCase().includes(search)
                  )
                : store.products;
            return ok({ data: filtered, meta: { total: filtered.length, page: 1, limit: 200, totalPages: 1 } });
        }

        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const rawImageUrls = Array.isArray(body.imageUrls)
                ? body.imageUrls.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
                : [];
            const primaryImageUrl =
                typeof body.imageUrl === "string" && body.imageUrl.trim()
                    ? body.imageUrl.trim()
                    : rawImageUrls[0] || "";
            const created: StoredProduct = {
                id: `prod-${crypto.randomBytes(4).toString("hex")}`,
                name: String(body.name || "New Product"),
                sku: String(body.sku || `SKU-${Date.now().toString().slice(-5)}`),
                category: String(body.category || "General"),
                brand: String(body.brand || "House Brand"),
                unit: String(body.unit || "Pcs"),
                hsnCode: body.hsnCode ? String(body.hsnCode) : undefined,
                imageUrl: primaryImageUrl || undefined,
                imageUrls: rawImageUrls.length > 0 ? rawImageUrls : (primaryImageUrl ? [primaryImageUrl] : []),
                purchasePrice: Number(body.purchasePrice || 0),
                sellingPrice: Number(body.sellingPrice || 0),
                mrp: Number(body.mrp || body.sellingPrice || 0),
                gstRate: Number(body.gstRate ?? 5),
                totalQuantity: Number(body.initialQuantity ?? body.initialStock ?? body.totalQuantity ?? 0),
                minStockLevel: Number(body.minStockLevel ?? 10),
                isActive: true,
                isDraft: Boolean(body.isDraft ?? false),
                description: body.description ? String(body.description) : undefined,
                hasVariants: Boolean(body.hasVariants ?? false),
                variantAttributes: Array.isArray(body.variantAttributes)
                    ? (body.variantAttributes as Array<Record<string, unknown>>)
                    : undefined,
                variants: Array.isArray(body.variants)
                    ? (body.variants as Array<Record<string, unknown>>)
                    : undefined,
                createdAt: new Date().toISOString(),
            };
            store.products.unshift(created);
            return ok(created, 201);
        }

        const prod = store.products.find((item) => item.id === sub1);
        if (sub1 && !sub2) {
            if (!prod) return fail("Product not found", 404);
            if (method === "GET") return ok(prod);
            if (method === "PATCH" || method === "PUT") {
                const body = await readJson(req);
                Object.assign(prod, body);
                return ok(prod);
            }
            if (method === "DELETE") {
                prod.isActive = false;
                return ok({ deleted: true });
            }
        }
        if (sub1 && sub2 === "publish" && prod) {
            prod.isDraft = false;
            prod.isActive = true;
            return ok(prod);
        }
        if (sub1 && sub2 === "restore" && prod) {
            prod.isActive = true;
            return ok(prod);
        }
        if (sub1 && sub2 === "hard") {
            store.products = store.products.filter((item) => item.id !== sub1);
            return ok({ deleted: true });
        }
    }

    // ── INVENTORY (/api/v1/inventory/*) ──
    if (resource === "inventory") {
        if (!sub1 && method === "GET") {
            return ok({ data: store.products, meta: { total: store.products.length } });
        }
        if (sub1 === "warehouses") {
            if (method === "GET") return ok(store.warehouses);
            if (method === "POST") {
                const body = await readJson(req);
                const wh = {
                    id: `wh-${crypto.randomBytes(3).toString("hex")}`,
                    name: String(body.name || "New Warehouse"),
                    code: String(body.code || `WH-${store.warehouses.length + 1}`),
                    address: String(body.address || ""),
                    city: String(body.city || ""),
                    isDefault: false,
                    isActive: true,
                };
                store.warehouses.push(wh);
                return ok(wh, 201);
            }
            if (sub2 && (method === "PUT" || method === "PATCH")) {
                const wh = store.warehouses.find((w) => w.id === sub2);
                if (wh) Object.assign(wh, await readJson(req));
                return ok(wh ?? {});
            }
        }
        if (sub1 === "low-stock") {
            const items = store.products
                .filter((item) => item.totalQuantity <= item.minStockLevel)
                .map((item) => ({
                    productId: item.id,
                    name: item.name,
                    sku: item.sku,
                    unit: item.unit,
                    currentStock: item.totalQuantity,
                    minStockLevel: item.minStockLevel,
                    deficit: Math.max(1, item.minStockLevel - item.totalQuantity + 10),
                }));
            return ok({ items, count: items.length });
        }
        if (sub1 === "valuation") {
            const totalValue = store.products.reduce((s, item) => s + item.totalQuantity * item.purchasePrice, 0);
            const retailValue = store.products.reduce((s, item) => s + item.totalQuantity * item.sellingPrice, 0);
            const totalUnits = store.products.reduce((s, item) => s + item.totalQuantity, 0);
            return ok({
                totalValue,
                grandTotal: totalValue,
                retailValue,
                totalUnits,
                totalSkus: store.products.length,
            });
        }
        if (sub1 === "adjust" && method === "POST") {
            const body = await readJson(req);
            const prod = store.products.find((item) => item.id === body.productId);
            if (prod) {
                const qty = Number(body.quantity || 0);
                const adjType = String(body.type || "IN").toUpperCase();
                prod.totalQuantity = Math.max(0, adjType === "OUT" ? prod.totalQuantity - qty : prod.totalQuantity + qty);
            }
            return ok({ adjusted: true, product: prod });
        }
        return ok({ data: [], items: [] });
    }

    // ── ORDERS (/api/v1/orders/*) ──
    if (resource === "orders") {
        if (!sub1 && method === "GET") {
            const status = url.searchParams.get("status");
            const search = (url.searchParams.get("search") || "").trim().toLowerCase();
            let list = store.orders;
            if (status && status !== "ALL") list = list.filter((o) => o.status === status);
            if (search) {
                list = list.filter(
                    (o) => o.orderNumber.toLowerCase().includes(search) || o.customer.name.toLowerCase().includes(search)
                );
            }
            return ok({ data: list, meta: { total: list.length, page: 1, limit: 50, totalPages: 1 } });
        }

        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const customer = store.customers.find((c) => c.id === body.customerId) ?? store.customers[0];
            if (!customer) return fail("Customer not found", 400);
            const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
            const hasCustomerGst = Boolean(
                (customer.gstNumber && customer.gstNumber.trim()) ||
                    (customer.gstin && customer.gstin.trim())
            );
            const orderType = String(body.orderType || (customer.type === "INDIVIDUAL" && !hasCustomerGst ? "B2C" : "B2B"));
            const applyGst = typeof body.applyGst === "boolean" ? body.applyGst : hasCustomerGst;

            let subtotal = 0;
            let taxAmount = 0;
            const builtItems: StoredOrderItem[] = rawItems.map((it, idx) => {
                const prod = store.products.find((item) => item.id === it.productId);
                const qty = Math.max(1, Number(it.quantity || 1));
                const price = Number(it.price ?? it.unitPrice ?? prod?.sellingPrice ?? 0);
                const discount = Number(it.discount || 0);
                const taxRate = applyGst
                    ? Number(it.taxRate ?? (prod?.gstRate && prod.gstRate > 0 ? prod.gstRate : 18))
                    : 0;
                const lineBase = Math.max(0, price * qty - discount);
                const lineTax = Math.round(lineBase * (taxRate / 100) * 100) / 100;
                const lineTotal = Math.round((lineBase + lineTax) * 100) / 100;
                subtotal = Math.round((subtotal + lineBase) * 100) / 100;
                taxAmount = Math.round((taxAmount + lineTax) * 100) / 100;

                if (prod) {
                    prod.totalQuantity = Math.max(0, prod.totalQuantity - qty);
                }
                return {
                    id: `oi-${Date.now()}-${idx}`,
                    productId: String(it.productId || prod?.id || ""),
                    productName: prod?.name || String(it.productName || "Item"),
                    sku: prod?.sku,
                    quantity: qty,
                    unit: prod?.unit || String(it.unit || "Pcs"),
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
            const orderNumber = `ORD-2026-${String(seq).padStart(4, "0")}`;
            const now = new Date().toISOString();
            const newOrder = {
                id: `ord-${crypto.randomBytes(4).toString("hex")}`,
                orderNumber,
                orderType,
                status: "CONFIRMED",
                paymentStatus: "UNPAID",
                source: "WEB",
                customerId: customer.id,
                customer: { id: customer.id, name: customer.name, phone: customer.phone, gstin: customer.gstin, city: customer.city },
                warehouseId: body.warehouseId ? String(body.warehouseId) : store.warehouses[0]?.id,
                subtotal,
                taxAmount,
                discountAmount: 0,
                netAmount,
                totalAmount: netAmount,
                paidAmount: 0,
                notes: body.notes ? String(body.notes) : undefined,
                items: builtItems,
                createdAt: now,
                updatedAt: now,
            };
            store.orders.unshift(newOrder);
            customer.outstandingAmount = Math.round((customer.outstandingAmount + netAmount) * 100) / 100;
            customer.totalOrders += 1;

            const invSeq = store.sequences.invoice++;
            const invNum = `INV-2026-${String(invSeq).padStart(4, "0")}`;
            const createdInvoice: StoredInvoice & { customOptions?: Record<string, unknown> } = {
                id: `inv-${crypto.randomBytes(4).toString("hex")}`,
                invoiceNumber: invNum,
                orderId: newOrder.id,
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
                createdAt: now,
                ...(applyGst
                    ? {}
                    : {
                          customOptions: {
                              title: "BILL OF SUPPLY",
                              subtitle: "Original for Recipient",
                              showGstNumber: false,
                              showTaxBreakup: false,
                          },
                      }),
            };
            store.invoices.unshift(createdInvoice);
            store.transactions.unshift({
                id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                customerId: customer.id,
                type: "INVOICE",
                amount: netAmount,
                direction: "DEBIT",
                date: now.split("T")[0],
                reference: invNum,
                description: `Sales Order ${orderNumber}`,
                createdAt: now,
            });

            return ok(newOrder, 201);
        }

        const order = store.orders.find((o) => o.id === sub1);
        if (sub1 && !sub2) {
            if (!order) return fail("Order not found", 404);
            if (method === "GET") {
                const linkedInvoice = store.invoices.find((i) => i.orderId === order.id);
                return ok({
                    ...order,
                    invoice: linkedInvoice
                        ? {
                              id: linkedInvoice.id,
                              invoiceNumber: linkedInvoice.invoiceNumber,
                              status: linkedInvoice.status,
                              totalAmount: linkedInvoice.totalAmount,
                              paidAmount: linkedInvoice.paidAmount,
                              balanceAmount: linkedInvoice.balanceAmount,
                          }
                        : undefined,
                });
            }
            if (method === "PATCH") {
                Object.assign(order, await readJson(req), { updatedAt: new Date().toISOString() });
                return ok(order);
            }
        }
        if (sub1 && sub2 && order) {
            const actionMap: Record<string, string> = {
                confirm: "CONFIRMED",
                pack: "PACKED",
                dispatch: "DISPATCHED",
                deliver: "DELIVERED",
                cancel: "CANCELLED",
            };
            if (actionMap[sub2]) {
                order.status = actionMap[sub2];
                order.updatedAt = new Date().toISOString();
                if (sub2 === "dispatch" || sub2 === "deliver") {
                    for (const item of order.items) {
                        const itRecord = item as unknown as {
                            orderedQty?: number;
                            deliveredQty?: number;
                            quantity: number;
                        };
                        itRecord.orderedQty = itRecord.orderedQty ?? itRecord.quantity;
                        itRecord.deliveredQty = itRecord.quantity;
                    }
                }
                return ok(order);
            }
            if (sub2 === "mark-paid") {
                const body = await readJson(req);
                const now = new Date().toISOString();
                const remainingOrderDue = Math.max(0, Number(order.netAmount || 0) - Number(order.paidAmount || 0));
                const rawAmount = body.amount !== undefined ? Number(body.amount) : remainingOrderDue;
                const payAmount = Math.round(Math.max(0, Number.isFinite(rawAmount) ? rawAmount : 0) * 100) / 100;
                if (payAmount <= 0) {
                    return fail("Payment amount must be greater than zero.", 400);
                }

                const methodStr = String(body.method || "CASH").toUpperCase();
                const payDate = typeof body.date === "string" && body.date.trim()
                    ? body.date.trim().slice(0, 10)
                    : now.split("T")[0];
                const seq = store.sequences.payment++;
                const receiptNumber = `RCP-2026-${String(seq).padStart(4, "0")}`;
                const refStr = typeof body.referenceNumber === "string" && body.referenceNumber.trim()
                    ? body.referenceNumber.trim()
                    : undefined;
                const notesStr = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : undefined;

                order.paidAmount = Math.round((Number(order.paidAmount || 0) + payAmount) * 100) / 100;
                order.paymentStatus = order.paidAmount >= Number(order.netAmount || 0) ? "PAID" : "PARTIAL";
                order.updatedAt = now;

                const inv = store.invoices.find((i) => i.orderId === order.id);
                if (inv) {
                    inv.paidAmount = Math.round((Number(inv.paidAmount || 0) + payAmount) * 100) / 100;
                    inv.balanceAmount = Math.round(Math.max(0, Number(inv.totalAmount || 0) - inv.paidAmount) * 100) / 100;
                    inv.status = inv.balanceAmount <= 0 ? "PAID" : "PARTIAL";
                }

                const paidAtIso = `${payDate}T${now.split("T")[1] || "10:00:00.000Z"}`;
                const paymentRecord = {
                    id: `pay-${crypto.randomBytes(4).toString("hex")}`,
                    receiptNumber,
                    referenceNumber: refStr ?? receiptNumber,
                    customerId: order.customerId,
                    customer: { id: order.customerId, name: order.customer.name },
                    invoiceId: inv?.id,
                    invoiceNumber: inv?.invoiceNumber,
                    amount: payAmount,
                    method: methodStr,
                    reference: refStr,
                    notes: notesStr,
                    status: "COMPLETED",
                    paidAt: paidAtIso,
                    createdAt: now,
                };
                store.payments.unshift(paymentRecord);

                store.transactions.push({
                    id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                    customerId: order.customerId,
                    type: "PAYMENT",
                    amount: payAmount,
                    direction: "CREDIT",
                    date: payDate,
                    reference: receiptNumber,
                    description: `Payment for Order ${order.orderNumber}${inv ? ` (${inv.invoiceNumber})` : ""}`,
                    paymentMethod: methodStr,
                    notes: notesStr ?? refStr,
                    createdAt: now,
                });

                recalculateCustomerBalance(store, order.customerId);
                return ok(order);
            }
            if (sub2 === "send-whatsapp") {
                return ok({ message: `Order ${order.orderNumber} summary queued for WhatsApp delivery.` });
            }
        }
    }

    // ── INVOICES (/api/v1/invoices/*) ──
    if (resource === "invoices") {
        if (!sub1 && method === "GET") {
            return ok({ data: store.invoices, meta: { total: store.invoices.length, page: 1, limit: 50, totalPages: 1 } });
        }
        const inv = store.invoices.find((i) => i.id === sub1);
        if (sub1 && !sub2 && method === "GET") {
            if (!inv) return fail("Invoice not found", 404);
            const { org } = findUserByToken(store, authHeader);
            const fullCustomer = store.customers.find((c) => c.id === inv.customerId);
            const invPayments = store.payments.filter((p) => p.invoiceId === inv.id);
            return ok({
                ...inv,
                invoiceDate: (inv as unknown as { invoiceDate?: string }).invoiceDate || inv.createdAt,
                customer: fullCustomer
                    ? {
                          ...inv.customer,
                          gstNumber: fullCustomer.gstNumber ?? fullCustomer.gstin,
                          fullAddress: fullCustomer.fullAddress,
                          city: fullCustomer.city,
                          state: fullCustomer.state,
                          email: fullCustomer.email,
                          phone: fullCustomer.phone,
                      }
                    : inv.customer,
                organization: {
                    id: org.id,
                    name: org.name,
                    gstNumber: org.gstNumber,
                    address: org.address,
                    city: org.city,
                    state: org.state,
                    phone: org.phone,
                    settings: org.settings,
                },
                payments: invPayments,
            });
        }
        if (sub1 && sub2 === "pdf") {
            if (!inv) return fail("Invoice not found", 404);
            const { org } = findUserByToken(store, authHeader);
            const savedOptions = (inv as unknown as { customOptions?: InvoicePdfCustomOptions }).customOptions;
            const safeInvNo = (inv.invoiceNumber || inv.id).replace(/[^a-zA-Z0-9._-]/g, "-");
            if (sub3 === "stream" && method === "POST") {
                const body = await readJson(req);
                const opts = (body.options as InvoicePdfCustomOptions | undefined) ?? savedOptions;
                const pdfBuffer = buildInvoicePdfBuffer(inv, org, opts);
                return new NextResponse(new Uint8Array(pdfBuffer), {
                    status: 200,
                    headers: {
                        "Content-Type": "application/pdf",
                        "Content-Disposition": `attachment; filename="Invoice-${safeInvNo}.pdf"`,
                        "Content-Length": String(pdfBuffer.length),
                        "Cache-Control": "no-store",
                    },
                });
            }
            if (method === "GET") {
                const pdfBuffer = buildInvoicePdfBuffer(inv, org, savedOptions);
                return new NextResponse(new Uint8Array(pdfBuffer), {
                    status: 200,
                    headers: {
                        "Content-Type": "application/pdf",
                        "Content-Disposition": `attachment; filename="Invoice-${safeInvNo}.pdf"`,
                        "Content-Length": String(pdfBuffer.length),
                        "Cache-Control": "no-store",
                    },
                });
            }
            const pdfUrl = `/api/v1/invoices/${inv.id}/pdf`;
            (inv as unknown as { pdfUrl?: string }).pdfUrl = pdfUrl;
            return ok({ url: pdfUrl, pdfUrl, generated: true });
        }
        if (sub1 && sub2 === "custom-options" && method === "PATCH") {
            if (!inv) return fail("Invoice not found", 404);
            const body = await readJson(req);
            (inv as unknown as { customOptions?: Record<string, unknown> }).customOptions = body;
            return ok({ customOptions: body });
        }
        if (sub1 && sub2 === "e-waybill" && method === "POST") {
            if (!inv) return fail("Invoice not found", 404);
            const body = await readJson(req);
            const distanceKm = Math.max(1, Number(body.distanceKm || 100));
            const validityDays = Math.max(1, Math.ceil(distanceKm / 200));
            const validUpto = new Date(Date.now() + validityDays * 86_400_000).toISOString();
            const ewayBillNo = `1810${String(Math.floor(10000000 + Math.random() * 89999999))}`;
            (inv as unknown as { eWayBillNumber?: string }).eWayBillNumber = ewayBillNo;
            (inv as unknown as { ewayBillDetails?: Record<string, unknown> }).ewayBillDetails = {
                ewayBillNo,
                vehicleNo: body.vehicleNo ? String(body.vehicleNo) : undefined,
                transporterName: body.transporterName ? String(body.transporterName) : undefined,
                transporterId: body.transporterId ? String(body.transporterId) : undefined,
                distanceKm,
                transportDocNo: body.transportDocNo ? String(body.transportDocNo) : undefined,
                transportMode: body.transportMode ? String(body.transportMode) : "ROAD",
                validUpto,
            };
            return ok((inv as unknown as { ewayBillDetails: Record<string, unknown> }).ewayBillDetails);
        }
        if (sub1 && sub2 === "payment-link") {
            if (!inv) return fail("Invoice not found", 404);
            const { org } = findUserByToken(store, authHeader);
            const upiId = typeof org.settings?.upiId === "string" ? org.settings.upiId.trim() : "";
            const amount = Number(inv.balanceAmount ?? inv.totalAmount ?? 0).toFixed(2);
            const paymentLink = upiId
                ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(org.name)}&am=${amount}&tr=${encodeURIComponent(inv.invoiceNumber)}&tn=Invoice+${encodeURIComponent(inv.invoiceNumber)}&cu=INR`
                : "";
            return ok({ paymentLink, upiId });
        }
        if (sub1 && sub2 === "send") return ok({ sent: true, message: "Invoice sent to customer." });
        if (sub1 && sub2 === "e-invoice") {
            if (!inv) return fail("Invoice not found", 404);
            const irn = `IRN${Date.now()}`;
            (inv as unknown as { eInvoiceIrn?: string }).eInvoiceIrn = irn;
            return ok({ irn, status: "GENERATED" });
        }
    }

    // ── PAYMENTS (/api/v1/payments/*) ──
    if (resource === "payments") {
        if (!sub1 && method === "GET") {
            const receiptRefs = new Set(store.payments.map((p) => p.receiptNumber));
            const basePayments = store.payments.map((p) => ({
                ...p,
                referenceNumber: (p as { referenceNumber?: string }).referenceNumber ?? p.reference ?? p.receiptNumber,
            }));
            const khataPayments = store.transactions
                .filter((t) => t.type === "PAYMENT" && (!t.reference || !receiptRefs.has(t.reference)))
                .map((t) => {
                    const cust = store.customers.find((c) => c.id === t.customerId);
                    const paidAt = t.date ? `${t.date.slice(0, 10)}T10:00:00.000Z` : t.createdAt;
                    return {
                        id: t.id,
                        receiptNumber: t.reference || `KHT-${t.id.slice(-4).toUpperCase()}`,
                        referenceNumber: t.reference || t.description || "Khata Payment",
                        customerId: t.customerId,
                        customer: { id: t.customerId, name: cust?.name || "Customer" },
                        amount: t.amount,
                        method: t.paymentMethod || "CASH",
                        reference: t.reference,
                        notes: t.notes,
                        status: "COMPLETED",
                        paidAt,
                        createdAt: t.createdAt || paidAt,
                    };
                });
            const combined = [...basePayments, ...khataPayments].sort((a, b) =>
                (b.paidAt || b.createdAt).localeCompare(a.paidAt || a.createdAt)
            );
            return ok({ data: combined, meta: { total: combined.length } });
        }
        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const customer = store.customers.find((c) => c.id === body.customerId) ?? store.customers[0];
            if (!customer) return fail("Customer not found", 400);
            const amount = Number(body.amount || 0);
            const seq = store.sequences.payment++;
            const now = new Date().toISOString();
            const receiptNumber = `RCP-2026-${String(seq).padStart(4, "0")}`;
            const rawRef = body.referenceNumber ?? body.reference;
            const refStr = rawRef ? String(rawRef) : undefined;
            const payment = {
                id: `pay-${crypto.randomBytes(4).toString("hex")}`,
                receiptNumber,
                referenceNumber: refStr ?? receiptNumber,
                customerId: customer.id,
                customer: { id: customer.id, name: customer.name },
                invoiceId: body.invoiceId ? String(body.invoiceId) : undefined,
                amount,
                method: String(body.method || "UPI"),
                reference: refStr,
                notes: body.notes ? String(body.notes) : undefined,
                status: "COMPLETED",
                paidAt: now,
                createdAt: now,
            };
            store.payments.unshift(payment);
            if (body.invoiceId) {
                const inv = store.invoices.find((i) => i.id === body.invoiceId);
                if (inv) {
                    inv.paidAmount += amount;
                    inv.balanceAmount = Math.max(0, inv.totalAmount - inv.paidAmount);
                    inv.status = inv.balanceAmount === 0 ? "PAID" : "PARTIAL";
                }
            }
            store.transactions.push({
                id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                customerId: customer.id,
                type: "PAYMENT",
                amount,
                direction: "CREDIT",
                date: now.split("T")[0],
                reference: receiptNumber,
                description: `Payment via ${payment.method}`,
                paymentMethod: payment.method,
                notes: payment.notes,
                createdAt: now,
            });
            recalculateCustomerBalance(store, customer.id);
            return ok(payment, 201);
        }
        if (sub1 === "outstanding") {
            for (const c of store.customers) {
                if (store.transactions.some((t) => t.customerId === c.id)) {
                    recalculateCustomerBalance(store, c.id);
                } else {
                    c.paymentScore = computeCustomerPaymentScore(store, c);
                }
            }
            const nowMs = Date.now();
            const items = store.customers
                .filter((c) => c.outstandingAmount > 0)
                .map((c) => {
                    const debitDates = store.transactions
                        .filter((t) => t.customerId === c.id && t.direction === "DEBIT" && t.date)
                        .map((t) => new Date(t.date).getTime())
                        .filter((ms) => Number.isFinite(ms));
                    const avgDaysOverdue =
                        debitDates.length > 0
                            ? Math.max(0, Math.floor((nowMs - Math.min(...debitDates)) / 86_400_000))
                            : 0;
                    const buckets = {
                        current: avgDaysOverdue <= 30 ? c.outstandingAmount : 0,
                        overdue30: avgDaysOverdue > 30 && avgDaysOverdue <= 60 ? c.outstandingAmount : 0,
                        overdue60: avgDaysOverdue > 60 && avgDaysOverdue <= 90 ? c.outstandingAmount : 0,
                        overdue90: avgDaysOverdue > 90 ? c.outstandingAmount : 0,
                    };
                    return {
                        customer: {
                            id: c.id,
                            name: c.name,
                            phone: c.phone ?? null,
                            paymentScore: c.paymentScore,
                        },
                        total: c.outstandingAmount,
                        avgDaysOverdue,
                        buckets,
                    };
                })
                .sort((a, b) => b.total - a.total);
            return ok(items);
        }
        if (sub1 === "collection-plan") {
            return ok({
                totalToCollect: store.customers.reduce((s, c) => s + c.outstandingAmount, 0),
                priorityCustomers: store.customers.map((c) => ({
                    customerId: c.id,
                    customerName: c.name,
                    phone: c.phone,
                    amountDue: c.outstandingAmount,
                    overdueDays: c.paymentScore < 75 ? 18 : 5,
                    priority: c.outstandingAmount > 25000 ? "HIGH" : "MEDIUM",
                })),
            });
        }
    }

    // ── SUPPLIERS (/api/v1/suppliers/*) ──
    if (resource === "suppliers") {
        if (!sub1 && method === "GET") {
            for (const s of store.suppliers) {
                recalculateSupplierBalance(store, s.id);
            }
            return ok({ data: store.suppliers, meta: { total: store.suppliers.length } });
        }
        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const sup = {
                id: `sup-${crypto.randomBytes(4).toString("hex")}`,
                name: String(body.name || "New Supplier"),
                contactPerson: body.contactPerson ? String(body.contactPerson) : undefined,
                phone: body.phone ? String(body.phone) : undefined,
                email: body.email ? String(body.email) : undefined,
                gstNumber: body.gstNumber ? String(body.gstNumber) : undefined,
                city: body.city ? String(body.city) : undefined,
                state: body.state ? String(body.state) : undefined,
                outstandingBalance: 0,
                isActive: true,
                createdAt: new Date().toISOString(),
            };
            store.suppliers.unshift(sup);
            return ok(sup, 201);
        }
        const sup = store.suppliers.find((s) => s.id === sub1);
        if (sub1 && !sub2) {
            if (!sup) return fail("Supplier not found", 404);
            recalculateSupplierBalance(store, sup.id);
            if (method === "GET") return ok(sup);
            if (method === "PATCH") {
                Object.assign(sup, await readJson(req));
                return ok(sup);
            }
        }
        if (sub1 && sub2 === "statement") {
            const { org } = findUserByToken(store, authHeader);
            const filters = {
                startDate: url.searchParams.get("startDate"),
                endDate: url.searchParams.get("endDate"),
                statementDate: url.searchParams.get("statementDate"),
            };
            const statement = buildSupplierStatement(store, org, sub1, filters);
            if (!statement) return fail("Supplier not found", 404);
            if (sub3 === "pdf" && method === "GET") {
                const pdfBuffer = buildSupplierStatementPdfBuffer(statement);
                const safeName = (sup?.name || "Supplier").replace(/[^a-zA-Z0-9._-]/g, "-");
                return new NextResponse(new Uint8Array(pdfBuffer), {
                    status: 200,
                    headers: {
                        "Content-Type": "application/pdf",
                        "Content-Disposition": `attachment; filename="Supplier-Summary-${safeName}.pdf"`,
                        "Content-Length": String(pdfBuffer.length),
                        "Cache-Control": "no-store",
                    },
                });
            }
            return ok(statement);
        }
        if (sub1 && sub2 === "payments" && method === "POST") {
            if (!sup) return fail("Supplier not found", 404);
            const body = await readJson(req);
            const amount = Math.max(0, Number(body.amount || 0));
            if (amount <= 0) return fail("Payment amount must be greater than zero", 400);
            const now = new Date().toISOString();
            const payRecord = {
                id: `spay-${crypto.randomBytes(4).toString("hex")}`,
                supplierId: sup.id,
                purchaseOrderId: body.purchaseOrderId ? String(body.purchaseOrderId) : undefined,
                amount,
                date: String(body.date || now.slice(0, 10)).slice(0, 10),
                paymentMethod: String(body.paymentMethod || "UPI"),
                notes: body.notes ? String(body.notes) : undefined,
                createdAt: now,
            };
            store.supplierPayments.push(payRecord);
            recalculateSupplierBalance(store, sup.id);
            return ok({ recorded: true, payment: payRecord, supplier: sup }, 201);
        }
    }

    // ── PURCHASE ORDERS (/api/v1/purchase-orders/*) ──
    if (resource === "purchase-orders") {
        if (!sub1 && method === "GET") {
            return ok({ data: store.purchaseOrders, meta: { total: store.purchaseOrders.length } });
        }
        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const sup = store.suppliers.find((s) => s.id === body.supplierId) ?? store.suppliers[0];
            if (!sup) return fail("Supplier not found", 400);
            const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
            const items = rawItems.map((it, idx) => {
                const prod = store.products.find((item) => item.id === it.productId);
                const qty = Number(it.quantity || 1);
                const price = Number(it.price || prod?.purchasePrice || 0);
                return {
                    id: `poi-${Date.now()}-${idx}`,
                    productId: String(it.productId || ""),
                    productName: prod?.name || "Item",
                    sku: prod?.sku,
                    quantity: qty,
                    orderedQty: qty,
                    receivedQty: 0,
                    deliveredQty: 0,
                    unit: String(it.unit || prod?.unit || "Pcs"),
                    price,
                    total: qty * price,
                    totalAmount: qty * price,
                    product: prod ? { id: prod.id, name: prod.name, sku: prod.sku, unit: prod.unit } : undefined,
                };
            });
            const seq = store.sequences.po++;
            const po = {
                id: `po-${crypto.randomBytes(4).toString("hex")}`,
                poNumber: `PO-2026-${String(seq).padStart(4, "0")}`,
                supplierId: sup.id,
                supplier: { id: sup.id, name: sup.name, phone: sup.phone },
                status: "ORDERED",
                totalAmount: items.reduce((s, i) => s + i.total, 0),
                expectedDate: body.expectedDate ? String(body.expectedDate) : undefined,
                notes: body.notes ? String(body.notes) : undefined,
                items,
                createdAt: new Date().toISOString(),
            };
            store.purchaseOrders.unshift(po);
            return ok(po, 201);
        }
        const po = store.purchaseOrders.find((item) => item.id === sub1);
        const buildEnrichedPo = (rawPo: NonNullable<typeof po>) => {
            const sup = store.suppliers.find((s) => s.id === rawPo.supplierId);
            return {
                ...rawPo,
                supplier: sup ? { id: sup.id, name: sup.name, phone: sup.phone } : rawPo.supplier,
                items: rawPo.items.map((it) => {
                    const prod = store.products.find((pr) => pr.id === it.productId);
                    const orderedQty = (it as { orderedQty?: number }).orderedQty ?? it.quantity;
                    const receivedQty = it.receivedQty ?? 0;
                    const totalAmount = (it as { totalAmount?: number }).totalAmount ?? it.total;
                    return {
                        ...it,
                        orderedQty,
                        receivedQty,
                        deliveredQty: receivedQty,
                        totalAmount,
                        product: prod
                            ? { id: prod.id, name: prod.name, sku: prod.sku, unit: prod.unit }
                            : { id: it.productId, name: it.productName, sku: "", unit: it.unit },
                    };
                }),
            };
        };
        if (sub1 && !sub2 && method === "GET") {
            return po ? ok(buildEnrichedPo(po)) : fail("Purchase order not found", 404);
        }
        if (sub1 && sub2 === "receive" && po) {
            const body = await readJson(req);
            const receivedLines = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
            if (receivedLines.length > 0) {
                for (const line of receivedLines) {
                    const it = po.items.find((x) => x.id === line.poItemId);
                    if (!it) continue;
                    const delta = Math.max(0, Math.min(it.quantity - it.receivedQty, Number(line.receivedQty || 0)));
                    if (delta <= 0) continue;
                    it.receivedQty += delta;
                    const prod = store.products.find((item) => item.id === it.productId);
                    if (prod) prod.totalQuantity += delta;
                }
            } else {
                for (const it of po.items) {
                    const delta = Math.max(0, it.quantity - it.receivedQty);
                    it.receivedQty = it.quantity;
                    const prod = store.products.find((item) => item.id === it.productId);
                    if (prod) prod.totalQuantity += delta;
                }
            }
            const allDone = po.items.every((it) => it.receivedQty >= it.quantity);
            const anyDone = po.items.some((it) => it.receivedQty > 0);
            po.status = allDone ? "RECEIVED" : anyDone ? "PARTIALLY_DELIVERED" : po.status;
            recalculateSupplierBalance(store, po.supplierId);
            return ok(buildEnrichedPo(po));
        }
    }

    // ── EXPENSES (/api/v1/expenses/*) ──
    if (resource === "expenses") {
        if (!sub1 && method === "GET") {
            return ok({ items: store.expenses, total: store.expenses.length, page: 1, limit: 20 });
        }
        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const exp = {
                id: `exp-${crypto.randomBytes(4).toString("hex")}`,
                title: String(body.title || body.description || "Operational Expense"),
                description: String(body.description || body.title || "Operational Expense"),
                vendorName: body.vendorName ? String(body.vendorName) : undefined,
                category: String(body.category || "OTHER"),
                type: String(body.type || "OPERATIONAL"),
                status: String(body.status || "APPROVED"),
                amount: Number(body.amount || 0),
                paymentMethod: String(body.paymentMethod || "UPI"),
                date: String(body.date || new Date().toISOString().split("T")[0]),
                notes: body.notes ? String(body.notes) : undefined,
                createdAt: new Date().toISOString(),
            };
            store.expenses.unshift(exp);
            return ok(exp, 201);
        }
        if (sub1 === "scan" && method === "POST") {
            return ok({ vendorName: "Scanned Receipt Vendor", amount: 1250, category: "SUPPLIES", date: new Date().toISOString().split("T")[0] });
        }
        if (sub1 && !sub2 && method === "DELETE") {
            store.expenses = store.expenses.filter((e) => e.id !== sub1);
            return ok({ deleted: true });
        }
        if (sub1 && sub2 === "status" && method === "PATCH") {
            const exp = store.expenses.find((e) => e.id === sub1);
            const body = await readJson(req);
            if (exp && body.status) exp.status = String(body.status);
            return ok(exp ?? {});
        }
    }

    // ── CREDIT NOTES / RETURNS ──
    if (resource === "credit-notes") {
        if (method === "GET") return ok({ data: store.creditNotes, meta: { total: store.creditNotes.length } });
        if (method === "POST") {
            const body = await readJson(req);
            const note = { id: `cn-${store.sequences.creditNote++}`, ...body, createdAt: new Date().toISOString() };
            store.creditNotes.unshift(note);
            return ok(note, 201);
        }
    }

    // ── REPORTS & TALLY ──
    if (resource === "reports") {
        if (sub1 === "commissions") {
            const activeOrders = store.orders.filter((o) => o.status !== "CANCELLED");
            const totalSales = activeOrders.reduce((s, o) => s + Number(o.netAmount || 0), 0);
            const totalCommissions = Math.round(totalSales * 0.02);
            const target = 300000;
            const salesmen =
                activeOrders.length > 0
                    ? [
                          {
                              salesmanId: "s-1",
                              name: "Vikram Patil",
                              territory: "Pune Central & PCMC",
                              orderCount: activeOrders.length,
                              totalSales,
                              target,
                              targetMonthly: target,
                              achievement: Number(((totalSales / target) * 100).toFixed(1)),
                              totalCommission: totalCommissions,
                          },
                      ]
                    : [];
            return ok({
                totalSales,
                totalCommissions,
                salesmen,
                summary: { totalSales, totalCommission: totalCommissions, activeSalesmen: salesmen.length },
            });
        }
        if (sub1 === "aging") {
            return ok(computeAgingReport(store));
        }
        if (sub1 === "pnl") {
            const startDate = url.searchParams.get("startDate");
            const endDate = url.searchParams.get("endDate");
            return ok(computePnLReport(store, startDate, endDate));
        }
        return ok({ data: [] });
    }

    if (resource === "tally") {
        if (sub1 === "config") {
            const { org } = findUserByToken(store, authHeader);
            return ok({ companyName: `${org.name} FY26-27`, syncMode: "XML_RPC", connected: true });
        }
        if (sub1 === "summary") {
            return ok({
                pendingVouchers: store.orders.filter((o) => o.status !== "CANCELLED").length,
                syncedVouchers: store.invoices.length,
                lastSyncedAt: new Date().toISOString(),
            });
        }
        if (sub1 === "pending") {
            return ok({ vouchers: store.orders.map((o) => ({ id: o.id, number: o.orderNumber, amount: o.netAmount, party: o.customer.name, date: o.createdAt })) });
        }
        return ok({ synced: true });
    }

    // ── ORG, USERS, BILLING, WHATSAPP, MARKETING ──
    if (resource === "org") {
        const { org } = findUserByToken(store, authHeader);
        if (!sub1) {
            if (method === "GET") return ok(sanitizeOrg(org));
            if (method === "PATCH") {
                Object.assign(org, await readJson(req));
                return ok(sanitizeOrg(org));
            }
        }
        if (sub1 === "settings") {
            if (method === "GET") return ok(org.settings);
            if (method === "PATCH") {
                Object.assign(org.settings, await readJson(req));
                return ok(org.settings);
            }
        }
        if (sub1 === "subscription") {
            return ok({ plan: org.plan, status: "ACTIVE", trialEndsAt: new Date(Date.now() + 14 * 86400_000).toISOString() });
        }
    }

    if (resource === "users") {
        const { user: currentUser, org } = findUserByToken(store, authHeader);
        if (method === "GET") {
            return ok(
                Array.from(store.users.values())
                    .filter((u) => u.orgId === org.id)
                    .map(sanitizeUser)
            );
        }
        if (method === "PATCH") {
            const body = await readJson(req);
            const target =
                !sub1 || sub1 === "me"
                    ? currentUser
                    : Array.from(store.users.values()).find((u) => u.id === sub1 && u.orgId === org.id);
            if (!target) return fail("User not found", 404);
            if (typeof body.firstName === "string" && body.firstName.trim()) {
                target.firstName = body.firstName.trim();
            }
            if ("lastName" in body) {
                target.lastName = typeof body.lastName === "string" && body.lastName.trim() ? body.lastName.trim() : undefined;
            }
            if ("phone" in body) {
                target.phone = typeof body.phone === "string" && body.phone.trim() ? body.phone.trim() : undefined;
            }
            return ok(sanitizeUser(target));
        }
        return ok({ updated: true });
    }

    if (resource === "whatsapp") {
        return ok({ connected: false, phoneNumber: null, status: "DISCONNECTED" });
    }

    if (resource === "marketing") {
        if (sub1 === "status") return ok({ connected: false, adAccountId: null });
        if (sub1 === "campaigns") return ok({ campaigns: [], data: [] });
        return ok({ ok: true });
    }

    // ── STORAGE (/api/v1/storage/*) ──
    if (resource === "storage") {
        if (sub1 === "upload" && method === "POST") {
            findUserByToken(store, authHeader);
            const formData = await req.formData().catch(() => null);
            const file = formData?.get("file");
            if (!file || typeof file === "string") {
                return fail("Please select an image file to upload.", 400);
            }
            if (file.size <= 0 || file.size > MAX_IMAGE_UPLOAD_BYTES) {
                return fail("Image file must be non-empty and under 20 MB.", 400);
            }
            const buf = new Uint8Array(await file.arrayBuffer());
            const detected = detectAllowedImageFormat(buf);
            if (!detected) {
                return fail("Only JPEG, PNG, WEBP, or AVIF images are supported.", 400);
            }
            const uploadsDir = getUploadsDir();
            fs.mkdirSync(uploadsDir, { recursive: true });
            const filename = `${crypto.randomUUID()}.${detected.ext}`;
            const targetPath = path.join(uploadsDir, filename);
            fs.writeFileSync(targetPath, buf);
            const urlPath = `/api/v1/storage/local/${filename}`;
            return ok({ url: urlPath, filename, mimeType: detected.mime, size: buf.length }, 201);
        }
        if (sub1 === "local" && method === "GET") {
            const rawSegments = p.slice(2).filter(Boolean);
            const filename = rawSegments.length === 1 ? rawSegments[0] : "";
            if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|avif)$/i.test(filename)) {
                return fail("File not found", 404);
            }
            const ext = path.extname(filename).slice(1).toLowerCase();
            const mime = EXTENSION_MIME_MAP[ext];
            if (!mime) {
                return fail("File not found", 404);
            }
            const uploadsDir = path.resolve(getUploadsDir());
            const filePath = path.resolve(uploadsDir, filename);
            if (!filePath.startsWith(uploadsDir + path.sep) || !fs.existsSync(filePath)) {
                return fail("File not found", 404);
            }
            const data = fs.readFileSync(filePath);
            return new NextResponse(data, {
                status: 200,
                headers: {
                    "Content-Type": mime,
                    "Content-Length": String(data.length),
                    "Cache-Control": "public, max-age=31536000, immutable",
                    "X-Content-Type-Options": "nosniff",
                },
            });
        }
    }

    if (resource === "billing") {
        return ok({ status: "ACTIVE", message: "Billing action processed" });
    }

    // ── AI COPILOT (/api/v1/ai/*) ──
    if (resource === "ai") {
        if (sub1 === "usage") {
            const { org } = findUserByToken(store, authHeader);
            const current = store.aiUsageCount;
            return ok({ current, used: current, limit: 500, plan: org.plan || "TRIAL" });
        }
        if (sub1 === "history" && method === "GET") {
            return ok(store.aiHistory);
        }
        if (sub1 === "sessions") {
            return ok(store.aiSessions);
        }
        if (sub1 === "query" && sub2 === "stream" && method === "POST") {
            const body = await readJson(req);
            const query = String(body.query || body.message || "").trim() || "Give me a business summary";
            const image = typeof body.image === "string" ? body.image : undefined;
            const sessionId = String(body.sessionId || `session-${Date.now()}`);
            const encoder = new TextEncoder();

            const stream = new ReadableStream({
                async start(controller) {
                    let accumulated = "";
                    try {
                        for await (const chunk of streamGeminiCopilotResponse(store, query, image)) {
                            accumulated += chunk;
                            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ token: chunk })}\n\n`));
                        }
                        store.aiUsageCount += 1;
                        store.aiHistory.push({
                            id: `aiq-${Date.now()}`,
                            sessionId,
                            query,
                            response: accumulated,
                            createdAt: new Date().toISOString(),
                        });
                        persistStandaloneStore(store);
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`));
                    } catch (err) {
                        const message = formatGeminiError(err);
                        controller.enqueue(
                            encoder.encode(`data: ${JSON.stringify({ error: "AI_UPSTREAM_ERROR", token: message })}\n\n`),
                        );
                    } finally {
                        controller.close();
                    }
                },
            });
            return new NextResponse(stream, {
                status: 200,
                headers: {
                    "Content-Type": "text/event-stream",
                    "Cache-Control": "no-cache, no-transform",
                    Connection: "keep-alive",
                },
            });
        }
        if (sub1 === "voice-query" && method === "POST") {
            const transcription = "Show today's pending collections and low stock items";
            let response = "";
            try {
                for await (const chunk of streamGeminiCopilotResponse(store, transcription)) {
                    response += chunk;
                }
            } catch (err) {
                return fail(formatGeminiError(err), 502, "AI_UPSTREAM_ERROR");
            }
            store.aiUsageCount += 1;
            return NextResponse.json({ transcription, response });
        }
        if (sub1 === "chat" && method === "POST") {
            const body = await readJson(req);
            const prompt = String(body.message || body.query || "").trim();
            if (!prompt) {
                return fail("A message is required.", 400);
            }
            let reply = "";
            try {
                for await (const chunk of streamGeminiCopilotResponse(store, prompt)) {
                    reply += chunk;
                }
            } catch (err) {
                return fail(formatGeminiError(err), 502, "AI_UPSTREAM_ERROR");
            }
            store.aiUsageCount += 1;
            const session = store.aiSessions[0];
            if (session) {
                session.messages.push(
                    { id: `m-${Date.now()}-u`, role: "user", content: prompt, createdAt: new Date().toISOString() },
                    { id: `m-${Date.now()}-a`, role: "assistant", content: reply, createdAt: new Date().toISOString() }
                );
            }
            return ok({ reply, content: reply, sessionId: session?.id ?? "session-welcome" });
        }
    }

    // ── CUSTOMER PORTAL (/api/v1/portal/:orgId/*) ──
    if (resource === "portal") {
        const orgKey = sub1;
        const portalAction = sub2;
        const org =
            store.orgs.get(orgKey) ??
            Array.from(store.orgs.values()).find((o) => o.slug === orgKey) ??
            Array.from(store.orgs.values())[0];

        if (portalAction === "storefront") {
            return ok({
                id: org.id,
                name: org.name,
                phone: org.phone || "9822001122",
                city: org.city || "Pune",
                state: org.state || "Maharashtra",
                businessType: org.businessType || "FMCG",
                tagline: "Direct-to-Kirana Wholesale Ordering Portal",
            });
        }
        if (portalAction === "catalog") {
            return ok(
                store.products
                    .filter((item) => item.isActive && !item.isDraft)
                    .map((item) => ({
                        id: item.id,
                        name: item.name,
                        sku: item.sku,
                        unit: item.unit,
                        price: item.sellingPrice,
                        sellingPrice: item.sellingPrice,
                        originalPrice: item.mrp,
                        mrp: item.mrp,
                        gstRate: item.gstRate,
                        stock: item.totalQuantity,
                        inStock: item.totalQuantity > 0,
                        category: item.category,
                        brand: item.brand,
                        description: item.description,
                        imageUrl: item.imageUrl,
                        imageUrls: item.imageUrls,
                    }))
            );
        }
        if (portalAction === "products" && sub3) {
            const item = store.products.find((pr) => pr.id === sub3);
            if (!item) return fail("Product not found", 404);
            return ok({
                ...item,
                price: item.sellingPrice,
                originalPrice: item.mrp,
                stock: item.totalQuantity,
                inStock: item.totalQuantity > 0,
            });
        }
        if (portalAction === "auth") {
            const body = method === "POST" ? await readJson(req) : {};
            const phone = typeof body.phone === "string" ? body.phone.trim() : "";
            const cust =
                (phone ? store.customers.find((c) => c.phone === phone || c.whatsappNumber === phone) : undefined) ??
                store.customers[0];
            if (!cust) {
                return fail("No customer account found. Add a customer in the dashboard first.", 404);
            }
            const token = `portal_${crypto.randomBytes(12).toString("hex")}`;
            store.portalTokens.set(token, { customerId: cust.id, orgId: org.id });
            return ok({
                token,
                customer: {
                    id: cust.id,
                    name: cust.name,
                    type: cust.type,
                    outstandingAmount: cust.outstandingAmount,
                    creditLimit: cust.creditLimit,
                },
            });
        }
        if (portalAction === "orders") {
            if (method === "GET") {
                if (sub3) {
                    const ord = store.orders.find((o) => o.id === sub3);
                    return ord ? ok(ord) : fail("Order not found", 404);
                }
                return ok(store.orders);
            }
            if (method === "POST") {
                const body = await readJson(req);
                const cust = store.customers[0];
                if (!cust) {
                    return fail("No customer account found. Add a customer in the dashboard first.", 400);
                }
                const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
                let total = 0;
                const items: StoredOrderItem[] = rawItems.map((it, idx) => {
                    const pr = store.products.find((x) => x.id === it.productId);
                    const qty = Math.max(1, Number(it.quantity || 1));
                    const price = Number(pr?.sellingPrice || it.price || 0);
                    total += qty * price;
                    return {
                        id: `poi-${Date.now()}-${idx}`,
                        productId: String(it.productId || ""),
                        productName: pr?.name || "Item",
                        quantity: qty,
                        unit: pr?.unit || "Pcs",
                        price,
                        unitPrice: price,
                        discount: 0,
                        taxRate: pr?.gstRate ?? 0,
                        taxAmount: 0,
                        totalAmount: qty * price,
                        total: qty * price,
                    };
                });
                const seq = store.sequences.order++;
                const order = {
                    id: `ord-${crypto.randomBytes(4).toString("hex")}`,
                    orderNumber: `ORD-2026-${String(seq).padStart(4, "0")}`,
                    orderType: "B2B",
                    status: "CONFIRMED",
                    paymentStatus: "UNPAID",
                    source: "PORTAL",
                    customerId: cust.id,
                    customer: { id: cust.id, name: cust.name, phone: cust.phone, gstin: cust.gstin, city: cust.city },
                    subtotal: total,
                    taxAmount: 0,
                    discountAmount: 0,
                    netAmount: total,
                    totalAmount: total,
                    paidAmount: 0,
                    items,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                };
                store.orders.unshift(order);
                return ok(order, 201);
            }
        }
        if (portalAction === "ledger" || portalAction === "profile") {
            const cust = store.customers[0];
            if (!cust) {
                return ok({
                    customer: null,
                    summary: { totalBilled: 0, totalPaid: 0, outstandingBalance: 0, creditLimit: 0 },
                    transactions: [],
                    recentOrders: [],
                });
            }
            const custOrders = store.orders.filter((o) => o.customerId === cust.id && o.status !== "CANCELLED");
            const totalBilled = custOrders.reduce((s, o) => s + Number(o.netAmount || 0), 0);
            const totalPaid = store.payments
                .filter((p) => p.customerId === cust.id)
                .reduce((s, p) => s + Number(p.amount || 0), 0);
            return ok({
                customer: cust,
                summary: {
                    totalBilled,
                    totalPaid,
                    outstandingBalance: cust.outstandingAmount,
                    creditLimit: cust.creditLimit,
                },
                transactions: store.transactions.filter((t) => t.customerId === cust.id),
                recentOrders: custOrders.slice(0, 5),
            });
        }
    }

    // ── PUBLIC LOCATION REQUEST ──
    if (resource === "public" && sub1 === "location-request") {
        if (method === "GET") {
            return ok({
                token: sub2,
                customerName: store.customers[0]?.name || "Retailer Store",
                orgName: Array.from(store.orgs.values())[0]?.name || "DistroAI Distributor",
                status: "PENDING",
            });
        }
        if (method === "POST") {
            return ok({ saved: true, message: "Store GPS coordinates updated." });
        }
    }

    // ── NOTIFICATIONS & WEB PUSH (/api/v1/notifications/*) ──
    if (resource === "notifications") {
        if (sub1 === "vapid-public-key" && method === "GET") {
            const publicKey =
                process.env.VAPID_PUBLIC_KEY ||
                process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ||
                DEFAULT_VAPID_PUBLIC_KEY;
            return ok({ publicKey });
        }
        if (sub1 === "push-subscription") {
            if (method === "POST") {
                const body = await readJson(req);
                const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
                if (!endpoint) return fail("Push subscription endpoint is required.", 400);
                return ok({ subscribed: true });
            }
            if (method === "DELETE") {
                return ok({ unsubscribed: true });
            }
        }
        if (sub1 === "test-push" && method === "POST") {
            return ok({ sent: true, message: "Test notification dispatched." });
        }
        if (sub1 && sub2 === "read" && method === "PATCH") {
            return ok({ updated: true });
        }
        if (!sub1 && method === "GET") {
            return ok([]);
        }
    }

    // ── FALLBACK FOR ANY OTHER AUXILIARY ENDPOINT ──
    return ok({ data: [], items: [], meta: { total: 0 } });
}

async function handleRequest(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
    const { path: rawSegments } = await context.params;
    const segments = rawSegments ?? [];

    const upstreamBase = process.env.API_INTERNAL_URL?.trim();
    if (upstreamBase) {
        return proxyToUpstream(req, segments, upstreamBase);
    }

    const store = getStandaloneStore();
    const res = await handleStandaloneRequest(req, segments, store);

    const method = req.method.toUpperCase();
    if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && res.status < 400) {
        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("text/event-stream")) {
            persistStandaloneStore(store);
        }
    }

    return res;
}

export const GET = handleRequest;
export const POST = handleRequest;
export const PUT = handleRequest;
export const PATCH = handleRequest;
export const DELETE = handleRequest;
export const OPTIONS = () => new NextResponse(null, { status: 204 });
