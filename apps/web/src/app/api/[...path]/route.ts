import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import {
    getStandaloneStore,
    persistStandaloneStore,
    issueTokenPair,
    findUserByToken,
    computeDashboardData,
    type StoredOrderItem,
    type StoredUser,
    type StoredOrg,
    type StandaloneStore,
} from "@/lib/server/standalone-store";
import {
    formatGeminiError,
    isGeminiConfigured,
    streamGeminiCopilotResponse,
} from "@/lib/server/ai-copilot";
import { computeAgingReport, computePnLReport } from "@/lib/server/standalone-reports";
import { proxyToUpstream } from "@/lib/server/upstream-proxy";

export const dynamic = "force-dynamic";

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
            const days = 14;
            const series = Array.from({ length: days }).map((_, idx) => {
                const d = new Date();
                d.setDate(d.getDate() - (days - 1 - idx));
                const dateStr = d.toISOString().split("T")[0];
                const dayOrders = store.orders.filter((o) => o.createdAt.startsWith(dateStr));
                const revenue = dayOrders.reduce((s, o) => s + o.netAmount, 0) + (idx % 3 === 0 ? 18500 : 12200) + idx * 1400;
                return { label: dateStr, date: dateStr, revenue, orders: Math.max(dayOrders.length, 2 + (idx % 4)) };
            });
            return ok({ series, data: series, totalRevenue: series.reduce((s, r) => s + r.revenue, 0) });
        }
        return ok({ summary: {}, items: [], series: [] });
    }

    // ── CUSTOMERS (/api/v1/customers/*) ──
    if (resource === "customers") {
        if (!sub1 && method === "GET") {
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
                creditLimit: Number(body.creditLimit || 50000),
                outstandingAmount: Number(body.openingBalance || 0),
                paymentScore: 85,
                totalOrders: 0,
                createdAt: new Date().toISOString(),
            };
            store.customers.unshift(created);
            return ok(created, 201);
        }

        const customer = store.customers.find((c) => c.id === sub1);
        if (sub1 && !sub2) {
            if (!customer) return fail("Customer not found", 404);
            if (method === "GET") return ok(customer);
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
                return ok({ logs: [], total: 0, page: 1, limit: 20 });
            }
            const txs = store.transactions.filter((t) => t.customerId === sub1);
            let running = 0;
            const entries = txs.map((t) => {
                running += t.direction === "DEBIT" ? t.amount : -t.amount;
                return { ...t, runningBalance: running };
            });
            return ok({
                customer,
                openingBalance: 0,
                closingBalance: customer?.outstandingAmount ?? running,
                totalDebits: txs.filter((t) => t.direction === "DEBIT").reduce((s, t) => s + t.amount, 0),
                totalCredits: txs.filter((t) => t.direction === "CREDIT").reduce((s, t) => s + t.amount, 0),
                entries,
                transactions: entries,
            });
        }

        if (sub1 && sub2 === "transactions") {
            if (method === "POST") {
                const body = await readJson(req);
                const amount = Number(body.amount || 0);
                const rawType = String(body.type || "INVOICE").toUpperCase();
                const isCredit = rawType === "PAYMENT" || rawType === "CREDIT_NOTE";
                const tx = {
                    id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                    customerId: sub1,
                    type: (["INVOICE", "PAYMENT", "CREDIT_NOTE", "DEBIT_NOTE", "OPENING_BALANCE"].includes(rawType)
                        ? rawType
                        : "INVOICE") as "INVOICE" | "PAYMENT" | "CREDIT_NOTE" | "DEBIT_NOTE" | "OPENING_BALANCE",
                    amount,
                    direction: (isCredit ? "CREDIT" : "DEBIT") as "DEBIT" | "CREDIT",
                    date: String(body.date || new Date().toISOString().split("T")[0]),
                    reference: body.reference ? String(body.reference) : undefined,
                    description: String(body.description || body.notes || rawType),
                    paymentMethod: body.paymentMethod ? String(body.paymentMethod) : undefined,
                    createdAt: new Date().toISOString(),
                };
                store.transactions.unshift(tx);
                if (customer) {
                    customer.outstandingAmount = Math.max(0, customer.outstandingAmount + (isCredit ? -amount : amount));
                }
                return ok(tx, 201);
            }
            if (sub3 && method === "DELETE") {
                store.transactions = store.transactions.filter((t) => t.id !== sub3);
                return ok({ deleted: true });
            }
        }

        if (sub1 && sub2 === "credit-score") {
            return ok({
                score: customer?.paymentScore ?? 85,
                tier: (customer?.paymentScore ?? 85) >= 85 ? "GOLD" : "SILVER",
                factors: ["Consistent UPI settlements", "Zero bounced cheques"],
            });
        }

        if (sub1 && sub2 === "activity") {
            return ok({ data: [], meta: { total: 0 } });
        }

        if (sub1 && sub2 === "statement") {
            const { org } = findUserByToken(store, authHeader);
            return ok({
                org: sanitizeOrg(org),
                customer,
                transactions: store.transactions.filter((t) => t.customerId === sub1),
                closingBalance: customer?.outstandingAmount ?? 0,
            });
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
            const created = {
                id: `prod-${crypto.randomBytes(4).toString("hex")}`,
                name: String(body.name || "New Product"),
                sku: String(body.sku || `SKU-${Date.now().toString().slice(-5)}`),
                category: String(body.category || "General"),
                brand: String(body.brand || "House Brand"),
                unit: String(body.unit || "Pcs"),
                hsnCode: body.hsnCode ? String(body.hsnCode) : undefined,
                purchasePrice: Number(body.purchasePrice || 0),
                sellingPrice: Number(body.sellingPrice || 0),
                mrp: Number(body.mrp || body.sellingPrice || 0),
                gstRate: Number(body.gstRate ?? 5),
                totalQuantity: Number(body.initialStock || body.totalQuantity || 0),
                minStockLevel: Number(body.minStockLevel || 10),
                isActive: true,
                isDraft: Boolean(body.isDraft ?? false),
                description: body.description ? String(body.description) : undefined,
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
            const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
            const orderType = String(body.orderType || "B2B");

            let subtotal = 0;
            let taxAmount = 0;
            const builtItems: StoredOrderItem[] = rawItems.map((it, idx) => {
                const prod = store.products.find((item) => item.id === it.productId);
                const qty = Math.max(1, Number(it.quantity || 1));
                const price = Number(it.price ?? it.unitPrice ?? prod?.sellingPrice ?? 0);
                const discount = Number(it.discount || 0);
                const taxRate = Number(it.taxRate ?? prod?.gstRate ?? 0);
                const lineBase = Math.max(0, price * qty - discount);
                const lineTax = orderType === "B2C" ? Math.round((lineBase - lineBase / (1 + taxRate / 100)) * 100) / 100 : Math.round(lineBase * (taxRate / 100) * 100) / 100;
                const lineTotal = orderType === "B2C" ? lineBase : Math.round((lineBase + lineTax) * 100) / 100;
                subtotal += orderType === "B2C" ? Math.round((lineBase - lineTax) * 100) / 100 : lineBase;
                taxAmount += lineTax;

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
            store.invoices.unshift({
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
            });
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
            if (method === "GET") return ok(order);
            if (method === "PATCH") {
                Object.assign(order, await readJson(req), { updatedAt: new Date().toISOString() });
                return ok(order);
            }
        }
        if (sub1 && sub2 && order) {
            const actionMap: Record<string, string> = {
                confirm: "CONFIRMED",
                dispatch: "DISPATCHED",
                deliver: "DELIVERED",
                cancel: "CANCELLED",
            };
            if (actionMap[sub2]) {
                order.status = actionMap[sub2];
                order.updatedAt = new Date().toISOString();
                return ok(order);
            }
            if (sub2 === "mark-paid") {
                order.paymentStatus = "PAID";
                order.paidAmount = order.netAmount;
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
            return ok(inv);
        }
        if (sub1 && sub2 === "pdf") return ok({ url: `/invoices/${sub1}`, generated: true });
        if (sub1 && sub2 === "payment-link") return ok({ paymentLink: `upi://pay?pa=sharmadistro@icici&am=${inv?.balanceAmount ?? 0}` });
        if (sub1 && sub2 === "send") return ok({ sent: true, message: "Invoice sent to customer." });
        if (sub1 && sub2 === "e-invoice") return ok({ irn: `IRN${Date.now()}`, status: "GENERATED" });
    }

    // ── PAYMENTS (/api/v1/payments/*) ──
    if (resource === "payments") {
        if (!sub1 && method === "GET") {
            return ok({ data: store.payments, meta: { total: store.payments.length } });
        }
        if (!sub1 && method === "POST") {
            const body = await readJson(req);
            const customer = store.customers.find((c) => c.id === body.customerId) ?? store.customers[0];
            const amount = Number(body.amount || 0);
            const seq = store.sequences.payment++;
            const now = new Date().toISOString();
            const payment = {
                id: `pay-${crypto.randomBytes(4).toString("hex")}`,
                receiptNumber: `RCP-2026-${String(seq).padStart(4, "0")}`,
                customerId: customer.id,
                customer: { id: customer.id, name: customer.name },
                invoiceId: body.invoiceId ? String(body.invoiceId) : undefined,
                amount,
                method: String(body.method || "UPI"),
                reference: body.reference ? String(body.reference) : undefined,
                notes: body.notes ? String(body.notes) : undefined,
                status: "COMPLETED",
                paidAt: now,
                createdAt: now,
            };
            store.payments.unshift(payment);
            customer.outstandingAmount = Math.max(0, Math.round((customer.outstandingAmount - amount) * 100) / 100);
            if (body.invoiceId) {
                const inv = store.invoices.find((i) => i.id === body.invoiceId);
                if (inv) {
                    inv.paidAmount += amount;
                    inv.balanceAmount = Math.max(0, inv.totalAmount - inv.paidAmount);
                    inv.status = inv.balanceAmount === 0 ? "PAID" : "PARTIAL";
                }
            }
            store.transactions.unshift({
                id: `tx-${crypto.randomBytes(4).toString("hex")}`,
                customerId: customer.id,
                type: "PAYMENT",
                amount,
                direction: "CREDIT",
                date: now.split("T")[0],
                reference: payment.receiptNumber,
                description: `Payment via ${payment.method}`,
                paymentMethod: payment.method,
                createdAt: now,
            });
            return ok(payment, 201);
        }
        if (sub1 === "outstanding") {
            const items = store.customers.filter((c) => c.outstandingAmount > 0);
            return ok({
                totalOutstanding: items.reduce((s, c) => s + c.outstandingAmount, 0),
                customers: items,
                data: items,
            });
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
            if (method === "GET") return ok(sup);
            if (method === "PATCH") {
                Object.assign(sup, await readJson(req));
                return ok(sup);
            }
        }
        if (sub1 && sub2 === "statement") {
            return ok({ supplier: sup, entries: [], closingBalance: sup?.outstandingBalance ?? 0 });
        }
        if (sub1 && sub2 === "payments" && method === "POST") {
            const body = await readJson(req);
            if (sup) sup.outstandingBalance = Math.max(0, sup.outstandingBalance - Number(body.amount || 0));
            return ok({ recorded: true, supplier: sup }, 201);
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
            const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
            const items = rawItems.map((it, idx) => {
                const prod = store.products.find((item) => item.id === it.productId);
                const qty = Number(it.quantity || 1);
                const price = Number(it.price || prod?.purchasePrice || 0);
                return {
                    id: `poi-${Date.now()}-${idx}`,
                    productId: String(it.productId || ""),
                    productName: prod?.name || "Item",
                    quantity: qty,
                    receivedQty: 0,
                    unit: String(it.unit || prod?.unit || "Pcs"),
                    price,
                    total: qty * price,
                };
            });
            const seq = store.sequences.po++;
            const po = {
                id: `po-${crypto.randomBytes(4).toString("hex")}`,
                poNumber: `PO-2026-${String(seq).padStart(4, "0")}`,
                supplierId: sup.id,
                supplier: { id: sup.id, name: sup.name },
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
        if (sub1 && !sub2 && method === "GET") {
            return po ? ok(po) : fail("Purchase order not found", 404);
        }
        if (sub1 && sub2 === "receive" && po) {
            po.status = "RECEIVED";
            for (const it of po.items) {
                it.receivedQty = it.quantity;
                const prod = store.products.find((item) => item.id === it.productId);
                if (prod) prod.totalQuantity += it.quantity;
            }
            return ok(po);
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
            const totalSales = store.orders.reduce((s, o) => s + o.netAmount, 0) + 165000;
            const totalCommissions = Math.round(totalSales * 0.02);
            return ok({
                totalSales,
                totalCommissions,
                salesmen: [
                    {
                        salesmanId: "s-1",
                        name: "Vikram Patil",
                        territory: "Pune Central & PCMC",
                        orderCount: store.orders.length + 16,
                        totalSales,
                        target: 300000,
                        targetMonthly: 300000,
                        achievement: Number(((totalSales / 300000) * 100).toFixed(1)),
                        totalCommission: totalCommissions,
                    },
                ],
                summary: { totalSales, totalCommission: totalCommissions, activeSalesmen: 1 },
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
            return ok({ companyName: "Sharma FMCG Distributors FY26-27", syncMode: "XML_RPC", connected: true });
        }
        if (sub1 === "summary") {
            return ok({ pendingVouchers: store.orders.length, syncedVouchers: 48, lastSyncedAt: new Date().toISOString() });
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
        if (method === "GET") {
            return ok(Array.from(store.users.values()).map(sanitizeUser));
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
            const cust = store.customers[0];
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
            return ok({
                customer: cust,
                summary: {
                    totalBilled: 85000,
                    totalPaid: 85000 - cust.outstandingAmount,
                    outstandingBalance: cust.outstandingAmount,
                    creditLimit: cust.creditLimit,
                },
                transactions: store.transactions.filter((t) => t.customerId === cust.id),
                recentOrders: store.orders.filter((o) => o.customerId === cust.id).slice(0, 5),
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
