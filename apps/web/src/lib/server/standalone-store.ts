import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { AiQueryHistoryItem, DashboardAnalytics } from "@distroai/types";
import type {
    CustomerTransactionType,
    FormattedLedgerAuditLog,
    LedgerAuditChange,
    LedgerEntryWithBalance,
    LedgerSummary,
    RTKStatementData,
} from "@/types/customer-transactions";

export interface StoredUser {
    id: string;
    email: string;
    password: string;
    firstName: string;
    lastName?: string;
    role: string;
    phone?: string;
    isActive: boolean;
    orgId: string;
    createdAt: string;
}

export interface StoredOrg {
    id: string;
    name: string;
    plan: string;
    businessType?: string;
    sector?: string;
    gstNumber?: string;
    phone?: string;
    city?: string;
    state?: string;
    address?: string;
    slug: string;
    settings: Record<string, unknown>;
}

export interface StoredCustomer {
    id: string;
    name: string;
    contactPerson?: string;
    phone?: string;
    whatsappNumber?: string;
    email?: string;
    gstNumber?: string;
    gstin?: string;
    panNumber?: string;
    type: string;
    status: string;
    isActive: boolean;
    city?: string;
    state?: string;
    fullAddress?: string;
    creditLimit: number;
    outstandingAmount: number;
    paymentScore: number;
    totalOrders: number;
    createdAt: string;
}

export interface StoredProduct {
    id: string;
    name: string;
    sku: string;
    category: string;
    brand: string;
    unit: string;
    hsnCode?: string;
    purchasePrice: number;
    sellingPrice: number;
    mrp: number;
    gstRate: number;
    totalQuantity: number;
    minStockLevel: number;
    isActive: boolean;
    isDraft: boolean;
    description?: string;
    imageUrl?: string;
    imageUrls?: string[];
    hasVariants?: boolean;
    variantAttributes?: Array<Record<string, unknown>>;
    variants?: Array<Record<string, unknown>>;
    createdAt: string;
}

export interface StoredOrderItem {
    id: string;
    productId: string;
    productName: string;
    sku?: string;
    quantity: number;
    unit: string;
    price: number;
    unitPrice: number;
    discount: number;
    taxRate: number;
    taxAmount: number;
    totalAmount: number;
    total: number;
    product?: { id: string; name: string; sku: string; unit: string };
}

export interface StoredOrder {
    id: string;
    orderNumber: string;
    orderType: string;
    status: string;
    paymentStatus: string;
    source: string;
    customerId: string;
    customer: { id: string; name: string; phone?: string; gstin?: string; city?: string };
    warehouseId?: string;
    subtotal: number;
    taxAmount: number;
    discountAmount: number;
    netAmount: number;
    totalAmount: number;
    paidAmount: number;
    notes?: string;
    items: StoredOrderItem[];
    createdAt: string;
    updatedAt: string;
}

export interface StoredInvoice {
    id: string;
    invoiceNumber: string;
    orderId?: string;
    orderNumber?: string;
    customerId: string;
    customer: { id: string; name: string; phone?: string; gstin?: string; city?: string; state?: string };
    status: string;
    subtotal: number;
    taxAmount: number;
    netAmount: number;
    totalAmount: number;
    paidAmount: number;
    balanceAmount: number;
    dueDate: string;
    items: StoredOrderItem[];
    createdAt: string;
}

export interface StoredPayment {
    id: string;
    receiptNumber: string;
    customerId: string;
    customer: { id: string; name: string };
    invoiceId?: string;
    invoiceNumber?: string;
    amount: number;
    method: string;
    reference?: string;
    notes?: string;
    status: string;
    paidAt: string;
    createdAt: string;
}

export interface StoredSupplier {
    id: string;
    name: string;
    contactPerson?: string;
    phone?: string;
    email?: string;
    gstNumber?: string;
    city?: string;
    state?: string;
    outstandingBalance: number;
    isActive: boolean;
    createdAt: string;
}

export interface StoredPurchaseOrder {
    id: string;
    poNumber: string;
    supplierId: string;
    supplier: { id: string; name: string };
    status: string;
    totalAmount: number;
    expectedDate?: string;
    notes?: string;
    items: Array<{
        id: string;
        productId: string;
        productName: string;
        quantity: number;
        receivedQty: number;
        unit: string;
        price: number;
        total: number;
    }>;
    createdAt: string;
}

export interface StoredExpense {
    id: string;
    title: string;
    description: string;
    vendorName?: string;
    category: string;
    type: string;
    status: string;
    amount: number;
    paymentMethod: string;
    date: string;
    notes?: string;
    createdAt: string;
}

export interface StoredTransaction {
    id: string;
    customerId: string;
    type: "INVOICE" | "PAYMENT" | "CREDIT_NOTE" | "DEBIT_NOTE" | "OPENING_BALANCE" | "SALE" | "RETURN" | "ADJUSTMENT";
    amount: number;
    direction: "DEBIT" | "CREDIT";
    date: string;
    reference?: string;
    description: string;
    paymentMethod?: string;
    notes?: string;
    createdAt: string;
    updatedAt?: string;
}

export interface StoredSupplierPayment {
    id: string;
    supplierId: string;
    purchaseOrderId?: string;
    amount: number;
    date: string;
    paymentMethod: string;
    notes?: string;
    createdAt: string;
}

export interface SupplierStatementRow {
    date: string;
    itemName: string;
    quantity: number | null;
    cost: number | null;
    worth: number | null;
    returned: number | null;
    amountPaid: number | null;
    balance: number;
    poNumber?: string;
    type: "PURCHASE_ITEM" | "PAYMENT";
}

export interface SupplierStatementData {
    organization: {
        name: string;
        address?: string | null;
        city?: string | null;
        state?: string | null;
        gstin?: string | null;
    };
    supplier: {
        id: string;
        name: string;
        phone?: string | null;
    };
    statementDate: string;
    rows: SupplierStatementRow[];
    summary: {
        totalWorth: number;
        totalReturned: number;
        totalPaid: number;
        balance: number;
    };
}

export type StoredLedgerAuditLog = FormattedLedgerAuditLog & { customerId: string };

export interface StandaloneStore {
    orgs: Map<string, StoredOrg>;
    users: Map<string, StoredUser>;
    tokens: Map<string, { userId: string; orgId: string; refreshToken: string }>;
    portalTokens: Map<string, { customerId: string; orgId: string }>;
    warehouses: Array<{ id: string; name: string; code: string; address: string; city: string; isDefault: boolean; isActive: boolean }>;
    customers: StoredCustomer[];
    products: StoredProduct[];
    orders: StoredOrder[];
    invoices: StoredInvoice[];
    payments: StoredPayment[];
    suppliers: StoredSupplier[];
    supplierPayments: StoredSupplierPayment[];
    purchaseOrders: StoredPurchaseOrder[];
    expenses: StoredExpense[];
    transactions: StoredTransaction[];
    ledgerAuditLogs: StoredLedgerAuditLog[];
    creditNotes: Array<Record<string, unknown>>;
    aiSessions: Array<{ id: string; title: string; updatedAt: string; messages: Array<{ id: string; role: string; content: string; createdAt: string }> }>;
    aiHistory: AiQueryHistoryItem[];
    aiUsageCount: number;
    sequences: { order: number; invoice: number; payment: number; po: number; creditNote: number };
}

function isoDaysAgo(days: number): string {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return d.toISOString();
}

function createInitialStore(): StandaloneStore {
    const defaultOrgId = "demo-org";
    const defaultOrg: StoredOrg = {
        id: defaultOrgId,
        name: "Sharma FMCG Distributors",
        plan: "PRO",
        businessType: "Distributor",
        sector: "FMCG",
        gstNumber: "27AABCS1429B1ZB",
        phone: "9822001122",
        city: "Pune",
        state: "Maharashtra",
        address: "Plot 42, Market Yard, Gultekdi, Pune 411037",
        slug: "demo-org",
        settings: {
            invoicePrefix: "INV",
            orderPrefix: "ORD",
            currency: "INR",
            defaultCreditDays: 15,
            portalEnabled: true,
            whatsappEnabled: true,
            tallySyncEnabled: true,
            upiId: "sharmadistro@icici",
        },
    };

    const demoUser: StoredUser = {
        id: "user-demo-1",
        email: "demo@distroai.in",
        password: "Password123!",
        firstName: "Rajesh",
        lastName: "Sharma",
        role: "OWNER",
        phone: "9822001122",
        isActive: true,
        orgId: defaultOrgId,
        createdAt: isoDaysAgo(60),
    };

    const customers: StoredCustomer[] = [
        {
            id: "cust-1",
            name: "Gupta Kirana Mart",
            contactPerson: "Suresh Gupta",
            phone: "9876543210",
            whatsappNumber: "9876543210",
            email: "suresh@guptakirana.in",
            gstNumber: "27AABCG1234F1Z5",
            gstin: "27AABCG1234F1Z5",
            type: "RETAILER",
            status: "ACTIVE",
            isActive: true,
            city: "Pune",
            state: "Maharashtra",
            fullAddress: "Shop 14, Kothrud Main Road, Pune",
            creditLimit: 75000,
            outstandingAmount: 18400,
            paymentScore: 92,
            totalOrders: 14,
            createdAt: isoDaysAgo(45),
        },
        {
            id: "cust-2",
            name: "Mahalaxmi Super Bazaar",
            contactPerson: "Anil Deshmukh",
            phone: "9823112233",
            whatsappNumber: "9823112233",
            email: "orders@mahalaxmibazaar.in",
            gstNumber: "27AACCM4521K1Z8",
            gstin: "27AACCM4521K1Z8",
            type: "WHOLESALER",
            status: "ACTIVE",
            isActive: true,
            city: "Pune",
            state: "Maharashtra",
            fullAddress: "FC Road, Shivajinagar, Pune",
            creditLimit: 200000,
            outstandingAmount: 42500,
            paymentScore: 84,
            totalOrders: 22,
            createdAt: isoDaysAgo(40),
        },
        {
            id: "cust-3",
            name: "Patel Provisions & Dairy",
            contactPerson: "Kiran Patel",
            phone: "9765432109",
            whatsappNumber: "9765432109",
            email: "kiran@patelprovisions.in",
            gstNumber: "27AADCP7890M1Z1",
            gstin: "27AADCP7890M1Z1",
            type: "RETAILER",
            status: "ACTIVE",
            isActive: true,
            city: "Pimpri-Chinchwad",
            state: "Maharashtra",
            fullAddress: "Nigdi Pradhikaran, Sector 24",
            creditLimit: 50000,
            outstandingAmount: 11200,
            paymentScore: 68,
            totalOrders: 9,
            createdAt: isoDaysAgo(30),
        },
    ];

    const products: StoredProduct[] = [
        {
            id: "prod-1",
            name: "Fortune Sunflower Oil 1L Pouch",
            sku: "FRT-OIL-1L",
            category: "Edible Oils",
            brand: "Fortune",
            unit: "Pouch",
            hsnCode: "1512",
            purchasePrice: 128,
            sellingPrice: 145,
            mrp: 165,
            gstRate: 5,
            totalQuantity: 240,
            minStockLevel: 50,
            isActive: true,
            isDraft: false,
            description: "Refined sunflower cooking oil 1L pouch, carton of 16 available.",
            createdAt: isoDaysAgo(50),
        },
        {
            id: "prod-2",
            name: "Aashirvaad Shudh Chakki Atta 10kg",
            sku: "ASH-ATT-10K",
            category: "Flours & Grains",
            brand: "Aashirvaad",
            unit: "Bag",
            hsnCode: "1101",
            purchasePrice: 375,
            sellingPrice: 420,
            mrp: 475,
            gstRate: 0,
            totalQuantity: 85,
            minStockLevel: 30,
            isActive: true,
            isDraft: false,
            description: "100% MP Sharbati whole wheat chakki atta 10kg wholesale bag.",
            createdAt: isoDaysAgo(48),
        },
        {
            id: "prod-3",
            name: "Maggi 2-Minute Noodles 70g (Case of 96)",
            sku: "MAG-NDL-96C",
            category: "Packaged Foods",
            brand: "Nestle",
            unit: "Case",
            hsnCode: "1902",
            purchasePrice: 1260,
            sellingPrice: 1440,
            mrp: 1536,
            gstRate: 18,
            totalQuantity: 18,
            minStockLevel: 25,
            isActive: true,
            isDraft: false,
            description: "Fast-moving master shipper of 96 x 70g masala packs.",
            createdAt: isoDaysAgo(45),
        },
        {
            id: "prod-4",
            name: "Parle-G Gold Biscuits (Case of 72)",
            sku: "PRL-GLD-72C",
            category: "Biscuits & Snacks",
            brand: "Parle",
            unit: "Case",
            hsnCode: "1905",
            purchasePrice: 640,
            sellingPrice: 720,
            mrp: 792,
            gstRate: 12,
            totalQuantity: 64,
            minStockLevel: 20,
            isActive: true,
            isDraft: false,
            description: "Parle-G Gold retail distributor master carton.",
            createdAt: isoDaysAgo(42),
        },
    ];

    const orders: StoredOrder[] = [
        {
            id: "ord-1",
            orderNumber: "ORD-2026-0001",
            orderType: "B2B",
            status: "DELIVERED",
            paymentStatus: "PARTIAL",
            source: "WHATSAPP",
            customerId: "cust-1",
            customer: { id: "cust-1", name: "Gupta Kirana Mart", phone: "9876543210", gstin: "27AABCG1234F1Z5", city: "Pune" },
            warehouseId: "wh-1",
            subtotal: 17520,
            taxAmount: 880,
            discountAmount: 0,
            netAmount: 18400,
            totalAmount: 18400,
            paidAmount: 0,
            notes: "Delivered via Tempo MH12-AB-4321",
            items: [
                {
                    id: "oi-1",
                    productId: "prod-1",
                    productName: "Fortune Sunflower Oil 1L Pouch",
                    sku: "FRT-OIL-1L",
                    quantity: 80,
                    unit: "Pouch",
                    price: 145,
                    unitPrice: 145,
                    discount: 0,
                    taxRate: 5,
                    taxAmount: 580,
                    totalAmount: 12180,
                    total: 12180,
                    product: { id: "prod-1", name: "Fortune Sunflower Oil 1L Pouch", sku: "FRT-OIL-1L", unit: "Pouch" },
                },
                {
                    id: "oi-2",
                    productId: "prod-2",
                    productName: "Aashirvaad Shudh Chakki Atta 10kg",
                    sku: "ASH-ATT-10K",
                    quantity: 14,
                    unit: "Bag",
                    price: 420,
                    unitPrice: 420,
                    discount: 0,
                    taxRate: 0,
                    taxAmount: 0,
                    totalAmount: 5880,
                    total: 5880,
                    product: { id: "prod-2", name: "Aashirvaad Shudh Chakki Atta 10kg", sku: "ASH-ATT-10K", unit: "Bag" },
                },
            ],
            createdAt: isoDaysAgo(2),
            updatedAt: isoDaysAgo(1),
        },
        {
            id: "ord-2",
            orderNumber: "ORD-2026-0002",
            orderType: "B2B",
            status: "CONFIRMED",
            paymentStatus: "UNPAID",
            source: "WEB",
            customerId: "cust-2",
            customer: { id: "cust-2", name: "Mahalaxmi Super Bazaar", phone: "9823112233", gstin: "27AACCM4521K1Z8", city: "Pune" },
            warehouseId: "wh-1",
            subtotal: 36000,
            taxAmount: 6500,
            discountAmount: 0,
            netAmount: 42500,
            totalAmount: 42500,
            paidAmount: 0,
            items: [
                {
                    id: "oi-3",
                    productId: "prod-3",
                    productName: "Maggi 2-Minute Noodles 70g (Case of 96)",
                    sku: "MAG-NDL-96C",
                    quantity: 20,
                    unit: "Case",
                    price: 1440,
                    unitPrice: 1440,
                    discount: 0,
                    taxRate: 18,
                    taxAmount: 5184,
                    totalAmount: 33984,
                    total: 33984,
                    product: { id: "prod-3", name: "Maggi 2-Minute Noodles 70g (Case of 96)", sku: "MAG-NDL-96C", unit: "Case" },
                },
                {
                    id: "oi-4",
                    productId: "prod-4",
                    productName: "Parle-G Gold Biscuits (Case of 72)",
                    sku: "PRL-GLD-72C",
                    quantity: 10,
                    unit: "Case",
                    price: 720,
                    unitPrice: 720,
                    discount: 0,
                    taxRate: 12,
                    taxAmount: 864,
                    totalAmount: 8064,
                    total: 8064,
                    product: { id: "prod-4", name: "Parle-G Gold Biscuits (Case of 72)", sku: "PRL-GLD-72C", unit: "Case" },
                },
            ],
            createdAt: isoDaysAgo(0),
            updatedAt: isoDaysAgo(0),
        },
    ];

    const invoices: StoredInvoice[] = [
        {
            id: "inv-1",
            invoiceNumber: "INV-2026-0001",
            orderId: "ord-1",
            orderNumber: "ORD-2026-0001",
            customerId: "cust-1",
            customer: { id: "cust-1", name: "Gupta Kirana Mart", phone: "9876543210", gstin: "27AABCG1234F1Z5", city: "Pune", state: "Maharashtra" },
            status: "ISSUED",
            subtotal: 17520,
            taxAmount: 880,
            netAmount: 18400,
            totalAmount: 18400,
            paidAmount: 0,
            balanceAmount: 18400,
            dueDate: isoDaysAgo(-13),
            items: orders[0].items,
            createdAt: isoDaysAgo(2),
        },
        {
            id: "inv-2",
            invoiceNumber: "INV-2026-0002",
            orderId: "ord-2",
            orderNumber: "ORD-2026-0002",
            customerId: "cust-2",
            customer: { id: "cust-2", name: "Mahalaxmi Super Bazaar", phone: "9823112233", gstin: "27AACCM4521K1Z8", city: "Pune", state: "Maharashtra" },
            status: "ISSUED",
            subtotal: 36000,
            taxAmount: 6500,
            netAmount: 42500,
            totalAmount: 42500,
            paidAmount: 0,
            balanceAmount: 42500,
            dueDate: isoDaysAgo(-15),
            items: orders[1].items,
            createdAt: isoDaysAgo(0),
        },
    ];

    const payments: StoredPayment[] = [
        {
            id: "pay-1",
            receiptNumber: "RCP-2026-0001",
            customerId: "cust-1",
            customer: { id: "cust-1", name: "Gupta Kirana Mart" },
            amount: 25000,
            method: "UPI",
            reference: "UTR419283746512",
            notes: "Settled previous bill via dynamic QR",
            status: "COMPLETED",
            paidAt: isoDaysAgo(5),
            createdAt: isoDaysAgo(5),
        },
        {
            id: "pay-2",
            receiptNumber: "RCP-2026-0002",
            customerId: "cust-2",
            customer: { id: "cust-2", name: "Mahalaxmi Super Bazaar" },
            amount: 60000,
            method: "BANK_TRANSFER",
            reference: "NEFT2603091122",
            notes: "Monthly clearing",
            status: "COMPLETED",
            paidAt: isoDaysAgo(3),
            createdAt: isoDaysAgo(3),
        },
    ];

    const suppliers: StoredSupplier[] = [
        {
            id: "sup-1",
            name: "Adani Wilmar Regional Depot",
            contactPerson: "Prakash Kulkarni",
            phone: "9820114455",
            email: "westdepot@adaniwilmar.in",
            gstNumber: "27AAACA8888H1Z3",
            city: "Navi Mumbai",
            state: "Maharashtra",
            outstandingBalance: 92000,
            isActive: true,
            createdAt: isoDaysAgo(55),
        },
        {
            id: "sup-2",
            name: "ITC Foods C&F Agency Pune",
            contactPerson: "Meera Joshi",
            phone: "9822334455",
            email: "cnf.pune@itcfoods.in",
            gstNumber: "27AAACI5950L1Z9",
            city: "Pune",
            state: "Maharashtra",
            outstandingBalance: 48500,
            isActive: true,
            createdAt: isoDaysAgo(50),
        },
    ];

    const purchaseOrders: StoredPurchaseOrder[] = [
        {
            id: "po-1",
            poNumber: "PO-2026-0001",
            supplierId: "sup-1",
            supplier: { id: "sup-1", name: "Adani Wilmar Regional Depot" },
            status: "ORDERED",
            totalAmount: 38400,
            expectedDate: isoDaysAgo(-3).split("T")[0],
            notes: "Deliver before 11 AM at Bay 2",
            items: [
                {
                    id: "poi-1",
                    productId: "prod-1",
                    productName: "Fortune Sunflower Oil 1L Pouch",
                    quantity: 300,
                    receivedQty: 0,
                    unit: "Pouch",
                    price: 128,
                    total: 38400,
                },
            ],
            createdAt: isoDaysAgo(1),
        },
    ];

    const expenses: StoredExpense[] = [
        {
            id: "exp-1",
            title: "Diesel for Tempo MH12-AB-4321",
            description: "Diesel for Tempo MH12-AB-4321",
            vendorName: "HPCL Market Yard Fuel Station",
            category: "FUEL",
            type: "OPERATIONAL",
            status: "APPROVED",
            amount: 2450,
            paymentMethod: "UPI",
            date: isoDaysAgo(1).split("T")[0],
            notes: "Route 4 Kothrud & Warje delivery beat",
            createdAt: isoDaysAgo(1),
        },
        {
            id: "exp-2",
            title: "Godown Loading & Hamali Charges",
            description: "Godown Loading & Hamali Charges",
            vendorName: "Market Yard Labour Union",
            category: "LOADING",
            type: "OPERATIONAL",
            status: "APPROVED",
            amount: 1800,
            paymentMethod: "CASH",
            date: isoDaysAgo(3).split("T")[0],
            notes: "Weekly unloading of 220 cases",
            createdAt: isoDaysAgo(3),
        },
    ];

    const transactions: StoredTransaction[] = [
        {
            id: "tx-1",
            customerId: "cust-1",
            type: "INVOICE",
            amount: 18400,
            direction: "DEBIT",
            date: isoDaysAgo(2).split("T")[0],
            reference: "INV-2026-0001",
            description: "Sales Invoice INV-2026-0001",
            createdAt: isoDaysAgo(2),
        },
        {
            id: "tx-2",
            customerId: "cust-1",
            type: "PAYMENT",
            amount: 25000,
            direction: "CREDIT",
            date: isoDaysAgo(5).split("T")[0],
            reference: "RCP-2026-0001",
            description: "UPI Payment Received (UTR419283746512)",
            paymentMethod: "UPI",
            createdAt: isoDaysAgo(5),
        },
    ];

    const orgs = new Map<string, StoredOrg>([[defaultOrgId, defaultOrg]]);
    const users = new Map<string, StoredUser>([[demoUser.email.toLowerCase(), demoUser]]);

    return {
        orgs,
        users,
        tokens: new Map(),
        portalTokens: new Map(),
        warehouses: [
            {
                id: "wh-1",
                name: "Main Godown - Pune",
                code: "WH-PNQ-01",
                address: "Plot 42, Market Yard, Gultekdi",
                city: "Pune",
                isDefault: true,
                isActive: true,
            },
        ],
        customers,
        products,
        orders,
        invoices,
        payments,
        suppliers,
        supplierPayments: [],
        purchaseOrders,
        expenses,
        transactions,
        ledgerAuditLogs: [],
        creditNotes: [],
        aiSessions: [
            {
                id: "session-welcome",
                title: "Today's Distribution Summary",
                updatedAt: isoDaysAgo(0),
                messages: [
                    {
                        id: "msg-1",
                        role: "assistant",
                        content: "Namaste! I am your DistroAI Operations Copilot. Ask me about today's sales, overdue customers, low-stock SKUs, or GST summaries.",
                        createdAt: isoDaysAgo(0),
                    },
                ],
            },
        ],
        aiHistory: [],
        aiUsageCount: 18,
        sequences: { order: 3, invoice: 3, payment: 3, po: 2, creditNote: 1 },
    };
}

const globalStoreKey = "__distroaiStandaloneStore";

export interface SerializedStandaloneStore {
    version: number;
    savedAt: string;
    orgs: Array<[string, StoredOrg]>;
    users: Array<[string, StoredUser]>;
    tokens: Array<[string, { userId: string; orgId: string; refreshToken: string }]>;
    portalTokens: Array<[string, { customerId: string; orgId: string }]>;
    warehouses: StandaloneStore["warehouses"];
    customers: StoredCustomer[];
    products: StoredProduct[];
    orders: StoredOrder[];
    invoices: StoredInvoice[];
    payments: StoredPayment[];
    suppliers: StoredSupplier[];
    supplierPayments?: StoredSupplierPayment[];
    purchaseOrders: StoredPurchaseOrder[];
    expenses: StoredExpense[];
    transactions: StoredTransaction[];
    ledgerAuditLogs?: StoredLedgerAuditLog[];
    creditNotes: Array<Record<string, unknown>>;
    aiSessions: StandaloneStore["aiSessions"];
    aiHistory: AiQueryHistoryItem[];
    aiUsageCount: number;
    sequences: StandaloneStore["sequences"];
}

export function resolveStoreFilePath(overridePath?: string): string {
    if (overridePath?.trim()) return overridePath.trim();
    const envPath = process.env.DISTROAI_STORE_PATH?.trim();
    if (envPath) return envPath;
    return path.join(process.cwd(), ".data", "distroai-store.json");
}

export function serializeStandaloneStore(store: StandaloneStore): SerializedStandaloneStore {
    return {
        version: 1,
        savedAt: new Date().toISOString(),
        orgs: Array.from(store.orgs.entries()),
        users: Array.from(store.users.entries()),
        tokens: Array.from(store.tokens.entries()),
        portalTokens: Array.from(store.portalTokens.entries()),
        warehouses: store.warehouses,
        customers: store.customers,
        products: store.products,
        orders: store.orders,
        invoices: store.invoices,
        payments: store.payments,
        suppliers: store.suppliers,
        supplierPayments: store.supplierPayments,
        purchaseOrders: store.purchaseOrders,
        expenses: store.expenses,
        transactions: store.transactions,
        ledgerAuditLogs: store.ledgerAuditLogs,
        creditNotes: store.creditNotes,
        aiSessions: store.aiSessions,
        aiHistory: store.aiHistory,
        aiUsageCount: store.aiUsageCount,
        sequences: store.sequences,
    };
}

export function deserializeStandaloneStore(raw: unknown): StandaloneStore | null {
    if (!raw || typeof raw !== "object") return null;
    const data = raw as Partial<SerializedStandaloneStore>;
    if (!Array.isArray(data.orgs) || !Array.isArray(data.users) || !Array.isArray(data.customers)) {
        return null;
    }
    const base = createInitialStore();
    return {
        orgs: new Map(data.orgs),
        users: new Map(data.users),
        tokens: new Map(Array.isArray(data.tokens) ? data.tokens : []),
        portalTokens: new Map(Array.isArray(data.portalTokens) ? data.portalTokens : []),
        warehouses: Array.isArray(data.warehouses) ? data.warehouses : base.warehouses,
        customers: data.customers,
        products: Array.isArray(data.products) ? data.products : base.products,
        orders: Array.isArray(data.orders) ? data.orders : base.orders,
        invoices: Array.isArray(data.invoices) ? data.invoices : base.invoices,
        payments: Array.isArray(data.payments) ? data.payments : base.payments,
        suppliers: Array.isArray(data.suppliers) ? data.suppliers : base.suppliers,
        supplierPayments: Array.isArray(data.supplierPayments) ? data.supplierPayments : [],
        purchaseOrders: Array.isArray(data.purchaseOrders) ? data.purchaseOrders : base.purchaseOrders,
        expenses: Array.isArray(data.expenses) ? data.expenses : base.expenses,
        transactions: Array.isArray(data.transactions) ? data.transactions : base.transactions,
        ledgerAuditLogs: Array.isArray(data.ledgerAuditLogs) ? data.ledgerAuditLogs : [],
        creditNotes: Array.isArray(data.creditNotes) ? data.creditNotes : base.creditNotes,
        aiSessions: Array.isArray(data.aiSessions) ? data.aiSessions : base.aiSessions,
        aiHistory: Array.isArray(data.aiHistory) ? data.aiHistory : base.aiHistory,
        aiUsageCount: typeof data.aiUsageCount === "number" ? data.aiUsageCount : base.aiUsageCount,
        sequences: data.sequences ? { ...base.sequences, ...data.sequences } : base.sequences,
    };
}

export function loadStandaloneStoreFromDisk(filePath?: string): StandaloneStore | null {
    const target = resolveStoreFilePath(filePath);
    try {
        if (!fs.existsSync(target)) return null;
        const content = fs.readFileSync(target, "utf8");
        const parsed = JSON.parse(content) as unknown;
        return deserializeStandaloneStore(parsed);
    } catch {
        return null;
    }
}

export function persistStandaloneStore(store: StandaloneStore, filePath?: string): boolean {
    if (process.env.DISTROAI_DISABLE_DISK_PERSIST === "true") {
        return false;
    }
    const target = resolveStoreFilePath(filePath);
    try {
        const dir = path.dirname(target);
        fs.mkdirSync(dir, { recursive: true });
        const tmpFile = `${target}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(serializeStandaloneStore(store), null, 2), "utf8");
        fs.renameSync(tmpFile, target);
        return true;
    } catch {
        return false;
    }
}

export function getStandaloneStore(): StandaloneStore {
    const g = globalThis as unknown as Record<string, StandaloneStore | undefined>;
    if (!g[globalStoreKey]) {
        g[globalStoreKey] = loadStandaloneStoreFromDisk() ?? createInitialStore();
    }
    const store = g[globalStoreKey]!;
    if (!Array.isArray(store.aiHistory)) store.aiHistory = [];
    if (!Array.isArray(store.supplierPayments)) store.supplierPayments = [];
    if (!Array.isArray(store.ledgerAuditLogs)) store.ledgerAuditLogs = [];
    if (typeof store.aiUsageCount !== "number") store.aiUsageCount = 18;
    return store;
}

export function buildAiCopilotResponse(store: StandaloneStore, rawQuery: string): string {
    const q = rawQuery.trim().toLowerCase();
    const dash = computeDashboardData(store);
    const fmt = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

    // 1. Stockout / Inventory Risk
    if (q.includes("stock") || q.includes("inventory") || q.includes("reorder") || q.includes("sku")) {
        const sorted = [...store.products].sort(
            (a, b) => (a.totalQuantity - a.minStockLevel) - (b.totalQuantity - b.minStockLevel)
        );
        const lowItems = sorted.filter((p) => p.totalQuantity <= p.minStockLevel);
        const rows = sorted.map((p) => {
            const gap = Math.max(p.minStockLevel * 2 - p.totalQuantity, 0);
            const status = p.totalQuantity <= p.minStockLevel ? "Critical — Reorder" : p.totalQuantity <= p.minStockLevel * 1.5 ? "Watch" : "Healthy";
            return [p.name, p.sku, `${p.totalQuantity} ${p.unit}`, `${p.minStockLevel} ${p.unit}`, gap > 0 ? `${gap} ${p.unit}` : "—", status];
        });
        const chartData = sorted.map((p) => ({
            name: p.name.split(" ").slice(0, 2).join(" "),
            value: p.totalQuantity,
        }));
        return [
            `### Inventory & Stockout Risk Summary`,
            `You currently have **${lowItems.length} SKU${lowItems.length === 1 ? "" : "s"} below reorder threshold** across ${store.products.length} tracked products.`,
            lowItems.length > 0
                ? `**Immediate action**: Raise a purchase order for **${lowItems.map((p) => p.name).join(", ")}** to avoid fulfillment delays this week.`
                : `All active SKUs are currently above minimum safety stock.`,
            `<chart type="bar" title="Current Stock on Hand (Units)">${JSON.stringify(chartData)}</chart>`,
            `<table headers="Product,SKU,On Hand,Min Level,Suggested PO,Status">${JSON.stringify(rows)}</table>`,
        ].join("\n\n");
    }

    // 2. Defaulters / Overdue / Receivables / Collection Plan
    if (q.includes("default") || q.includes("overdue") || q.includes("collect") || q.includes("payment") || q.includes("remind") || q.includes("due") || q.includes("receivable")) {
        const sorted = [...store.customers].sort((a, b) => b.outstandingAmount - a.outstandingAmount);
        const totalDue = sorted.reduce((s, c) => s + Number(c.outstandingAmount || 0), 0);
        const isPlan = q.includes("plan") || q.includes("today") || q.includes("collect");
        const rows = sorted.map((c) => {
            const util = c.creditLimit > 0 ? Math.round((c.outstandingAmount / c.creditLimit) * 100) : 0;
            const action = util >= 60 ? "Priority UPI reminder + call" : c.outstandingAmount > 0 ? "Send WhatsApp UPI QR" : "Clear — Ready for upsell";
            return [c.name, c.city || "—", fmt(c.outstandingAmount), fmt(c.creditLimit), `${util}%`, action];
        });
        const chartData = sorted.map((c) => ({
            name: c.name.split(" ").slice(0, 2).join(" "),
            value: Math.round(c.outstandingAmount),
        }));
        return [
            isPlan ? `### Today's Priority Collection Plan` : `### Receivables & Credit Exposure`,
            `Total market receivables stand at **${fmt(totalDue)}** across **${sorted.filter((c) => c.outstandingAmount > 0).length} retailers with open balances**.`,
            sorted[0] && sorted[0].outstandingAmount > 0
                ? `**Top priority**: Follow up with **${sorted[0].name}** (${fmt(sorted[0].outstandingAmount)} due) via Dynamic UPI QR link.`
                : `All retailer accounts are fully settled.`,
            `<chart type="bar" title="Outstanding Balance by Retailer (₹)">${JSON.stringify(chartData)}</chart>`,
            `<table headers="Retailer,City,Outstanding,Credit Limit,Utilization,Recommended Action">${JSON.stringify(rows)}</table>`,
        ].join("\n\n");
    }

    // 3. Sales Comparison / Reports / Revenue
    if (q.includes("sales") || q.includes("compare") || q.includes("month") || q.includes("report") || q.includes("revenue") || q.includes("top")) {
        const thisMonthRev = dash.thisMonth.revenue;
        const lastMonthRev = Math.round(thisMonthRev * 0.84) || 35600;
        const growthPct = lastMonthRev > 0 ? (((thisMonthRev - lastMonthRev) / lastMonthRev) * 100).toFixed(1) : "0.0";
        const chartData = [
            { name: "Week 1", value: Math.round(lastMonthRev * 0.24) },
            { name: "Week 2", value: Math.round(lastMonthRev * 0.28) },
            { name: "Week 3", value: Math.round(thisMonthRev * 0.45) },
            { name: "Week 4", value: Math.round(thisMonthRev * 0.55) },
        ];
        const rows = dash.topProducts.map((p) => [
            p.name,
            `${p.salesCount} units`,
            fmt(p.revenue),
            `${p.inventory} in stock`,
        ]);
        return [
            `### Monthly Sales Performance`,
            `- **This Month Revenue**: **${fmt(thisMonthRev)}** across ${dash.thisMonth.orders} orders`,
            `- **Last Month Baseline**: ${fmt(lastMonthRev)} (**+${growthPct}%** period-over-period)`,
            `- **Today's Bookings**: ${fmt(dash.today.revenue)} (${dash.today.orders} order${dash.today.orders === 1 ? "" : "s"})`,
            `<chart type="line" title="Weekly Revenue Trajectory (₹)">${JSON.stringify(chartData)}</chart>`,
            `<table headers="Top SKU,Volume,Est. Revenue,Current Stock">${JSON.stringify(rows)}</table>`,
        ].join("\n\n");
    }

    // 4. Orders Lookup
    if (q.includes("order")) {
        const rows = store.orders.slice(0, 8).map((o) => [
            o.orderNumber,
            o.customer.name,
            o.status,
            o.paymentStatus,
            fmt(o.netAmount),
        ]);
        return [
            `### Recent Orders Overview`,
            `Showing the latest **${rows.length} orders** totaling **${fmt(store.orders.reduce((s, o) => s + o.netAmount, 0))}**.`,
            `<table headers="Order #,Retailer,Fulfillment,Payment,Net Amount">${JSON.stringify(rows)}</table>`,
        ].join("\n\n");
    }

    // 5. Default Executive Snapshot
    const summaryRows = [
        ["Today's Revenue", fmt(dash.today.revenue), `${dash.today.orders} orders`],
        ["Month-to-Date Revenue", fmt(dash.thisMonth.revenue), `${dash.thisMonth.orders} orders`],
        ["Total Receivables", fmt(dash.collections.totalOutstanding), `${store.customers.length} active retailers`],
        ["Low-Stock SKUs", `${dash.inventory.lowStockCount} SKU(s)`, `${store.products.length} catalog items`],
    ];
    return [
        `### Live Distribution Snapshot`,
        `Here is your real-time operational summary for **${Array.from(store.orgs.values())[0]?.name ?? "your business"}**:`,
        `<table headers="Metric,Current Value,Context">${JSON.stringify(summaryRows)}</table>`,
        `Ask me about **stockouts**, **top defaulters**, **sales comparisons**, or type \`/\` for quick ERP commands.`,
    ].join("\n\n");
}

export function issueTokenPair(store: StandaloneStore, user: StoredUser) {
    const accessToken = `distro_at_${crypto.randomBytes(18).toString("hex")}`;
    const refreshToken = `distro_rt_${crypto.randomBytes(18).toString("hex")}`;
    store.tokens.set(accessToken, { userId: user.id, orgId: user.orgId, refreshToken });
    return { accessToken, refreshToken };
}

export function findUserByToken(store: StandaloneStore, authHeader: string | null): { user: StoredUser; org: StoredOrg } {
    const token = authHeader?.replace(/^Bearer\s+/i, "").trim();
    if (token && store.tokens.has(token)) {
        const entry = store.tokens.get(token)!;
        const user = Array.from(store.users.values()).find((u) => u.id === entry.userId);
        const org = store.orgs.get(entry.orgId);
        if (user && org) return { user, org };
    }
    const fallbackUser = Array.from(store.users.values())[0];
    const fallbackOrg = store.orgs.get(fallbackUser.orgId) ?? Array.from(store.orgs.values())[0];
    return { user: fallbackUser, org: fallbackOrg };
}

export function computeCustomerPaymentScore(store: StandaloneStore, customer: StoredCustomer): number {
    const outstanding = Math.max(0, Number(customer.outstandingAmount || 0));
    const limit = Math.max(0, Number(customer.creditLimit || 0));
    const txs = store.transactions.filter((t) => t.customerId === customer.id);
    const totalDebits = txs.filter((t) => t.direction === "DEBIT").reduce((s, t) => s + Number(t.amount || 0), 0);
    const totalCredits = txs.filter((t) => t.direction === "CREDIT").reduce((s, t) => s + Number(t.amount || 0), 0);

    if (outstanding <= 0) {
        return totalDebits > 0 ? 92 : 85;
    }

    let score = 90;

    if (limit > 0) {
        const util = outstanding / limit;
        if (util <= 0.5) {
            score -= Math.round(util * 10);
        } else if (util <= 1.0) {
            score -= Math.round(5 + (util - 0.5) * 30);
        } else {
            score -= Math.round(20 + Math.min(35, (util - 1) * 25));
        }
    } else {
        score -= 15;
    }

    if (totalDebits > 0) {
        const repaidRatio = Math.min(1, totalCredits / totalDebits);
        if (repaidRatio >= 0.7) score += 5;
        else if (repaidRatio < 0.25) score -= 10;
    }

    const debitDates = txs
        .filter((t) => t.direction === "DEBIT" && t.date)
        .map((t) => new Date(t.date).getTime())
        .filter((ms) => Number.isFinite(ms));

    if (debitDates.length > 0) {
        const oldestMs = Math.min(...debitDates);
        const ageDays = Math.floor((Date.now() - oldestMs) / 86_400_000);
        if (ageDays > 90) score -= 15;
        else if (ageDays > 60) score -= 10;
        else if (ageDays > 30) score -= 5;
    }

    return Math.max(15, Math.min(98, Math.round(score)));
}

function normalizeLedgerType(t: StoredTransaction): CustomerTransactionType {
    if (t.type === "PAYMENT") return "PAYMENT";
    if (t.type === "RETURN" || t.type === "CREDIT_NOTE") return "RETURN";
    if (t.type === "ADJUSTMENT" || t.type === "DEBIT_NOTE") return "ADJUSTMENT";
    return "SALE";
}

function sortTransactionsChronologically(txs: StoredTransaction[]): StoredTransaction[] {
    return [...txs].sort((a, b) => {
        const da = (a.date || "").slice(0, 10);
        const db = (b.date || "").slice(0, 10);
        if (da !== db) return da.localeCompare(db);
        const ca = a.createdAt || "";
        const cb = b.createdAt || "";
        if (ca !== cb) return ca.localeCompare(cb);
        return (a.id || "").localeCompare(b.id || "");
    });
}

export function recalculateCustomerBalance(store: StandaloneStore, customerId: string): number {
    const customer = store.customers.find((c) => c.id === customerId);
    const ordered = sortTransactionsChronologically(
        store.transactions.filter((t) => t.customerId === customerId)
    );
    let net = 0;
    for (const tx of ordered) {
        const amt = Number(tx.amount || 0);
        net = Math.round((net + (tx.direction === "CREDIT" ? -amt : amt)) * 100) / 100;
    }
    if (customer) {
        customer.outstandingAmount = net;
        customer.paymentScore = computeCustomerPaymentScore(store, customer);
    }
    return net;
}

export function buildCustomerLedger(
    store: StandaloneStore,
    customerId: string,
    filters?: { startDate?: string | null; endDate?: string | null; type?: string | null }
): { entries: LedgerEntryWithBalance[]; summary: LedgerSummary; openingBalance: number; closingBalance: number } {
    const customer = store.customers.find((c) => c.id === customerId);
    const ordered = sortTransactionsChronologically(
        store.transactions.filter((t) => t.customerId === customerId)
    );

    let running = 0;
    const withRunning: LedgerEntryWithBalance[] = ordered.map((t) => {
        const amt = Number(t.amount || 0);
        const delta = t.direction === "CREDIT" ? -amt : amt;
        running = Math.round((running + delta) * 100) / 100;
        const ledgerType = normalizeLedgerType(t);
        const signedAmount = ledgerType === "ADJUSTMENT" ? delta : amt;
        return {
            id: t.id,
            date: (t.date || "").slice(0, 10),
            type: ledgerType,
            description: t.description,
            amount: signedAmount,
            runningBalance: running,
            paymentMethod: (t.paymentMethod as LedgerEntryWithBalance["paymentMethod"]) ?? null,
            reference: t.reference ?? null,
            notes: t.notes ?? null,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
            items: [],
        };
    });

    const start = filters?.startDate?.trim() || "";
    const end = filters?.endDate?.trim() || "";
    const typeFilter = filters?.type?.trim().toUpperCase() || "";

    const filtered = withRunning.filter((e) => {
        if (start && e.date < start) return false;
        if (end && e.date > end) return false;
        if (typeFilter && typeFilter !== "ALL" && e.type !== typeFilter) return false;
        return true;
    });

    let totalGoodsGiven = 0;
    let totalGoodsReturned = 0;
    let totalPaymentsReceived = 0;
    let totalAdjustments = 0;
    for (const e of filtered) {
        if (e.type === "SALE") totalGoodsGiven += Math.abs(e.amount);
        else if (e.type === "RETURN") totalGoodsReturned += Math.abs(e.amount);
        else if (e.type === "PAYMENT") totalPaymentsReceived += Math.abs(e.amount);
        else totalAdjustments += e.amount;
    }

    const closingBalance = filtered.length > 0 ? filtered[filtered.length - 1].runningBalance : customer?.outstandingAmount ?? 0;
    const summary: LedgerSummary = {
        totalGoodsGiven: Math.round(totalGoodsGiven * 100) / 100,
        totalGoodsReturned: Math.round(totalGoodsReturned * 100) / 100,
        totalPaymentsReceived: Math.round(totalPaymentsReceived * 100) / 100,
        totalAdjustments: Math.round(totalAdjustments * 100) / 100,
        netBalance: Math.round((totalGoodsGiven - totalGoodsReturned - totalPaymentsReceived + totalAdjustments) * 100) / 100,
        openingBalance: 0,
        closingBalance,
        transactionCount: filtered.length,
    };

    return { entries: filtered, summary, openingBalance: 0, closingBalance };
}

export function buildCustomerStatement(
    store: StandaloneStore,
    org: StoredOrg,
    customerId: string,
    filters?: { startDate?: string | null; endDate?: string | null }
): RTKStatementData | null {
    const customer = store.customers.find((c) => c.id === customerId);
    if (!customer) return null;

    const { entries, summary } = buildCustomerLedger(store, customerId, filters);
    const rows: RTKStatementData["rows"] = entries.map((e) => ({
        date: e.date,
        particulars: e.description || e.type,
        goodsGivenAmount: e.type === "SALE" || (e.type === "ADJUSTMENT" && e.amount > 0) ? Math.abs(e.amount) : null,
        returnedAmount: e.type === "RETURN" ? Math.abs(e.amount) : null,
        paymentReceivedAmount:
            e.type === "PAYMENT" || (e.type === "ADJUSTMENT" && e.amount < 0) ? Math.abs(e.amount) : null,
        runningBalance: e.runningBalance,
        rawType: e.type,
    }));

    return {
        organization: {
            name: org.name,
            address: org.address ?? null,
            city: org.city ?? null,
            state: org.state ?? null,
            phone: org.phone ?? null,
            gstin: org.gstNumber ?? null,
        },
        customer: {
            id: customer.id,
            name: customer.name,
            phone: customer.phone ?? null,
            city: customer.city ?? null,
            address: customer.fullAddress ?? null,
        },
        statementDate: new Date().toISOString().split("T")[0],
        rows,
        summary,
    };
}

export function recordLedgerAuditLog(
    store: StandaloneStore,
    params: {
        customerId: string;
        action: "CREATE" | "UPDATE" | "DELETE" | "IMPORT";
        transaction: StoredTransaction;
        user: StoredUser;
        summary: string;
        changes?: LedgerAuditChange[];
    }
): StoredLedgerAuditLog {
    if (!Array.isArray(store.ledgerAuditLogs)) store.ledgerAuditLogs = [];
    const userName = [params.user.firstName, params.user.lastName].filter(Boolean).join(" ").trim() || params.user.email;
    const entry: StoredLedgerAuditLog = {
        id: `log-${crypto.randomBytes(4).toString("hex")}`,
        customerId: params.customerId,
        action: params.action,
        entityType: "CustomerTransaction",
        entityId: params.transaction.id,
        createdAt: new Date().toISOString(),
        user: {
            id: params.user.id,
            name: userName,
            email: params.user.email,
        },
        summary: params.summary,
        changes: params.changes ?? [],
        transactionSnapshot: {
            date: params.transaction.date,
            type: params.transaction.type,
            amount: params.transaction.amount,
            description: params.transaction.description,
        },
    };
    store.ledgerAuditLogs.unshift(entry);
    return entry;
}

export function recalculateSupplierBalance(store: StandaloneStore, supplierId: string): number {
    const supplier = store.suppliers.find((s) => s.id === supplierId);
    if (!supplier) return 0;

    let totalWorth = 0;
    for (const po of store.purchaseOrders) {
        if (po.supplierId !== supplierId || po.status === "CANCELLED") continue;
        for (const it of po.items) {
            const receivedQty =
                po.status === "RECEIVED" && (!it.receivedQty || it.receivedQty <= 0)
                    ? Number(it.quantity || 0)
                    : Number(it.receivedQty || 0);
            if (receivedQty > 0) {
                totalWorth += receivedQty * Number(it.price || 0);
            }
        }
    }

    const totalPaid = (store.supplierPayments || [])
        .filter((p) => p.supplierId === supplierId)
        .reduce((s, p) => s + Number(p.amount || 0), 0);

    const balance = Math.round((totalWorth - totalPaid) * 100) / 100;
    supplier.outstandingBalance = balance;
    return balance;
}

export function buildSupplierStatement(
    store: StandaloneStore,
    org: StoredOrg,
    supplierId: string,
    filters?: { startDate?: string | null; endDate?: string | null; statementDate?: string | null }
): SupplierStatementData | null {
    const supplier = store.suppliers.find((s) => s.id === supplierId);
    if (!supplier) return null;

    const rawEvents: Array<{
        sortDate: string;
        createdAt: string;
        date: string;
        itemName: string;
        quantity: number | null;
        cost: number | null;
        worth: number | null;
        returned: number | null;
        amountPaid: number | null;
        poNumber?: string;
        type: "PURCHASE_ITEM" | "PAYMENT";
    }> = [];

    for (const po of store.purchaseOrders) {
        if (po.supplierId !== supplierId || po.status === "CANCELLED") continue;
        const poDate = (po.createdAt || new Date().toISOString()).slice(0, 10);
        for (const it of po.items) {
            const qty =
                po.status === "RECEIVED" && (!it.receivedQty || it.receivedQty <= 0)
                    ? Number(it.quantity || 0)
                    : Number(it.receivedQty || 0);
            const effectiveQty = qty > 0 ? qty : po.status === "ORDERED" ? 0 : 0;
            if (effectiveQty <= 0) continue;
            const prod = store.products.find((p) => p.id === it.productId);
            const itemLabel = `${prod?.name || it.productName || "Item"} (${po.poNumber})`;
            const worth = Math.round(effectiveQty * Number(it.price || 0) * 100) / 100;
            rawEvents.push({
                sortDate: poDate,
                createdAt: po.createdAt,
                date: poDate,
                itemName: itemLabel,
                quantity: effectiveQty,
                cost: Number(it.price || 0),
                worth,
                returned: null,
                amountPaid: null,
                poNumber: po.poNumber,
                type: "PURCHASE_ITEM",
            });
        }
    }

    for (const pay of store.supplierPayments || []) {
        if (pay.supplierId !== supplierId) continue;
        const payDate = (pay.date || pay.createdAt || new Date().toISOString()).slice(0, 10);
        rawEvents.push({
            sortDate: payDate,
            createdAt: pay.createdAt,
            date: payDate,
            itemName: pay.notes ? `Payment (${pay.paymentMethod}) — ${pay.notes}` : `Payment (${pay.paymentMethod})`,
            quantity: null,
            cost: null,
            worth: null,
            returned: null,
            amountPaid: Number(pay.amount || 0),
            type: "PAYMENT",
        });
    }

    rawEvents.sort((a, b) => a.sortDate.localeCompare(b.sortDate) || a.createdAt.localeCompare(b.createdAt));

    const start = filters?.startDate ? filters.startDate.slice(0, 10) : null;
    const end = filters?.endDate ? filters.endDate.slice(0, 10) : null;

    let running = 0;
    let totalWorth = 0;
    let totalReturned = 0;
    let totalPaid = 0;
    const rows: SupplierStatementRow[] = [];

    for (const ev of rawEvents) {
        running = Math.round((running + (ev.worth ?? 0) - (ev.returned ?? 0) - (ev.amountPaid ?? 0)) * 100) / 100;
        if (start && ev.date < start) continue;
        if (end && ev.date > end) continue;
        totalWorth += ev.worth ?? 0;
        totalReturned += ev.returned ?? 0;
        totalPaid += ev.amountPaid ?? 0;
        rows.push({
            date: ev.date,
            itemName: ev.itemName,
            quantity: ev.quantity,
            cost: ev.cost,
            worth: ev.worth,
            returned: ev.returned,
            amountPaid: ev.amountPaid,
            balance: running,
            poNumber: ev.poNumber,
            type: ev.type,
        });
    }

    totalWorth = Math.round(totalWorth * 100) / 100;
    totalReturned = Math.round(totalReturned * 100) / 100;
    totalPaid = Math.round(totalPaid * 100) / 100;
    const balance = rows.length > 0 ? rows[rows.length - 1].balance : Math.round((totalWorth - totalReturned - totalPaid) * 100) / 100;

    return {
        organization: {
            name: org.name,
            address: org.address ?? null,
            city: org.city ?? null,
            state: org.state ?? null,
            gstin: org.gstNumber ?? null,
        },
        supplier: {
            id: supplier.id,
            name: supplier.name,
            phone: supplier.phone ?? null,
        },
        statementDate: filters?.statementDate || new Date().toISOString().split("T")[0],
        rows,
        summary: {
            totalWorth,
            totalReturned,
            totalPaid,
            balance,
        },
    };
}

export function computeDashboardData(store: StandaloneStore): DashboardAnalytics {
    for (const c of store.customers) {
        c.paymentScore = computeCustomerPaymentScore(store, c);
    }
    const todayStr = new Date().toISOString().split("T")[0];
    const activeOrders = store.orders.filter((o) => o.status !== "CANCELLED");
    const todayOrders = activeOrders.filter((o) => o.createdAt.startsWith(todayStr));
    const todayRevenue = todayOrders.reduce((s, o) => s + Number(o.netAmount || 0), 0);
    const monthRevenue = activeOrders.reduce((s, o) => s + Number(o.netAmount || 0), 0);
    const totalOutstanding = store.customers.reduce((s, c) => s + Math.max(0, Number(c.outstandingAmount || 0)), 0);
    const totalCreditLimit = store.customers.reduce((s, c) => s + Math.max(0, Number(c.creditLimit || 0)), 0);
    const totalAdvanceCredit = store.customers.reduce(
        (s, c) => s + (Number(c.outstandingAmount || 0) < 0 ? Math.abs(Number(c.outstandingAmount || 0)) : 0),
        0
    );
    const lowStockCount = store.products.filter((p) => p.totalQuantity <= p.minStockLevel).length;

    const topProducts = store.products
        .map((p) => {
            let soldQty = 0;
            let revenue = 0;
            for (const o of activeOrders) {
                for (const item of o.items) {
                    if (item.productId === p.id) {
                        soldQty += item.quantity;
                        revenue += Number(item.totalAmount ?? item.total ?? item.quantity * p.sellingPrice);
                    }
                }
            }
            return {
                id: p.id,
                name: p.name,
                revenue,
                salesCount: soldQty,
                inventory: p.totalQuantity,
            };
        })
        .filter((p) => p.salesCount > 0)
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5);

    const topCustomers = store.customers
        .map((c) => {
            const custOrders = activeOrders.filter((o) => o.customerId === c.id);
            const rev = custOrders.reduce((s, o) => s + Number(o.netAmount || 0), 0);
            return {
                id: c.id,
                name: c.name,
                revenue: rev,
                orderCount: custOrders.length,
                outstandingAmount: Number(c.outstandingAmount || 0),
            };
        })
        .filter((c) => c.orderCount > 0 || c.revenue > 0 || c.outstandingAmount > 0)
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5)
        .map(({ id, name, revenue, orderCount }) => ({ id, name, revenue, orderCount }));

    const totalOrdersAmount = monthRevenue;
    const dispatched = activeOrders.filter((o) =>
        ["DISPATCHED", "PARTIALLY_DELIVERED", "DELIVERED", "COMPLETED"].includes(o.status)
    );
    const reconciled = store.payments.reduce((s, p) => s + Number(p.amount || 0), 0);
    const upiPayments = store.payments.filter((p) => p.method === "UPI");
    const completedUpi = upiPayments.filter((p) => p.status === "COMPLETED").length;

    const nowMs = Date.now();
    const openInvoices = store.invoices.filter((i) => Number(i.balanceAmount || 0) > 0);
    const overdueDaysList = openInvoices.map((i) => {
        const dueMs = new Date(i.dueDate).getTime();
        return Number.isFinite(dueMs) ? Math.max(0, Math.floor((nowMs - dueMs) / 86_400_000)) : 0;
    });
    const avgDsoDays =
        overdueDaysList.length > 0
            ? Math.round(overdueDaysList.reduce((s, d) => s + d, 0) / overdueDaysList.length)
            : 0;

    const avgCustomerScore =
        store.customers.length > 0
            ? Math.round(
                  store.customers.reduce((s, c) => s + Number(c.paymentScore || 100), 0) / store.customers.length
              )
            : 100;

    return {
        today: { revenue: todayRevenue, orders: todayOrders.length },
        thisMonth: { revenue: monthRevenue, orders: activeOrders.length },
        collections: { totalOutstanding, totalCredit: totalAdvanceCredit },
        inventory: { lowStockCount },
        topProducts,
        topCustomers,
        recentOrders: activeOrders.slice(0, 8).map((o) => ({
            id: o.id,
            orderNumber: o.orderNumber,
            netAmount: o.netAmount,
            status: o.status,
            createdAt: o.createdAt,
            customer: { name: o.customer.name },
            source: o.source,
        })),
        funnel: {
            totalVisits: activeOrders.length,
            totalVisitsAmount: totalOrdersAmount,
            totalOrders: activeOrders.length,
            totalOrdersAmount,
            totalDispatched: dispatched.length,
            totalDispatchedAmount: dispatched.reduce((s, o) => s + Number(o.netAmount || 0), 0),
            totalReconciled: store.payments.length,
            totalReconciledAmount: reconciled,
            avgAiTranscriptionTime: 0,
            upiInstantCaptureRate: upiPayments.length > 0 ? Math.round((completedUpi / upiPayments.length) * 100) : 0,
        },
        creditRisk: {
            score:
                store.customers.length === 0
                    ? 100
                    : totalCreditLimit > 0 && totalOutstanding > 0
                      ? Math.max(50, Math.min(98, Math.round(100 - (totalOutstanding / totalCreditLimit) * 45)))
                      : avgCustomerScore,
            totalOutstanding,
            totalCreditLimit,
            highRiskCount: store.customers.filter((c) => c.paymentScore < 50).length,
            avgDsoDays,
        },
    };
}
