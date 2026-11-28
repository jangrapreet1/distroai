export interface ApiEnvelope<T> {
    success: boolean;
    data: T;
    message?: string;
    meta?: PaginationMeta;
    error?: {
        code: string;
        message: string;
    };
}

export interface PaginationMeta {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
}

export type UserRole = "OWNER" | "ADMIN" | "MANAGER" | "SALES" | "STAFF" | "WAREHOUSE";

export interface UserProfile {
    id: string;
    email: string;
    firstName: string;
    lastName?: string;
    role: UserRole | string;
    phone?: string;
    isActive: boolean;
}

export interface OrganizationProfile {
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
    slug?: string;
}

export type CustomerType = "RETAILER" | "WHOLESALER" | "DISTRIBUTOR" | "DEALER" | string;

export interface CustomerRecord {
    id: string;
    name: string;
    phone?: string;
    email?: string;
    gstin?: string;
    city?: string;
    state?: string;
    address?: string;
    type: CustomerType;
    creditLimit: number;
    creditDays: number;
    outstandingAmount: number;
    paymentScore: number;
    isActive: boolean;
    totalOrders: number;
    createdAt: string;
    updatedAt?: string;
}

export interface ProductRecord {
    id: string;
    name: string;
    sku: string;
    barcode?: string;
    hsnCode?: string;
    category: string;
    brand?: string;
    unit: string;
    sellingPrice: number;
    mrp: number;
    costPrice: number;
    gstRate: number;
    totalQuantity: number;
    minStockLevel: number;
    description?: string;
    isActive: boolean;
    isDraft?: boolean;
    createdAt: string;
}

export type OrderStatus =
    | "DRAFT"
    | "PENDING"
    | "CONFIRMED"
    | "PACKED"
    | "DISPATCHED"
    | "DELIVERED"
    | "CANCELLED"
    | string;

export type PaymentStatus = "UNPAID" | "PARTIAL" | "PAID" | "REFUNDED" | string;

export interface OrderItemRecord {
    id: string;
    productId: string;
    productName: string;
    quantity: number;
    unit: string;
    price: number;
    unitPrice: number;
    discount: number;
    taxRate: number;
    taxAmount: number;
    totalAmount: number;
    total: number;
}

export interface OrderCustomerSummary {
    id: string;
    name: string;
    phone?: string;
    gstin?: string;
    city?: string;
}

export interface OrderRecord {
    id: string;
    orderNumber: string;
    orderType: string;
    status: OrderStatus;
    paymentStatus: PaymentStatus;
    source: string;
    customerId: string;
    customer: OrderCustomerSummary;
    subtotal: number;
    taxAmount: number;
    discountAmount: number;
    netAmount: number;
    totalAmount: number;
    paidAmount: number;
    notes?: string;
    items: OrderItemRecord[];
    createdAt: string;
    updatedAt: string;
}

export interface InvoiceRecord {
    id: string;
    invoiceNumber: string;
    orderId?: string;
    orderNumber?: string;
    customerId: string;
    customerName: string;
    customer?: OrderCustomerSummary;
    issueDate: string;
    dueDate: string;
    subtotal: number;
    taxAmount: number;
    totalAmount: number;
    paidAmount: number;
    balanceDue: number;
    status: string;
    irn?: string;
    items: OrderItemRecord[];
    createdAt: string;
}

export interface PaymentRecord {
    id: string;
    receiptNumber: string;
    customerId: string;
    customerName: string;
    orderId?: string;
    invoiceId?: string;
    amount: number;
    method: string;
    status: string;
    reference?: string;
    notes?: string;
    date: string;
    createdAt: string;
}

export interface DashboardAnalytics {
    today: { revenue: number; orders: number };
    thisMonth: { revenue: number; orders: number };
    collections: { totalOutstanding: number; totalCredit: number };
    inventory: { lowStockCount: number };
    topProducts: Array<{
        id: string;
        name: string;
        revenue: number;
        salesCount: number;
        inventory: number;
    }>;
    topCustomers: Array<{
        id: string;
        name: string;
        revenue: number;
        orderCount: number;
    }>;
    recentOrders: Array<{
        id: string;
        orderNumber: string;
        netAmount: number;
        status: string;
        createdAt: string;
        customer: { name: string };
        source: string;
    }>;
    funnel: {
        totalVisits: number;
        totalVisitsAmount: number;
        totalOrders: number;
        totalOrdersAmount: number;
        totalDispatched: number;
        totalDispatchedAmount: number;
        totalReconciled: number;
        totalReconciledAmount: number;
        avgAiTranscriptionTime: number;
        upiInstantCaptureRate: number;
    };
    creditRisk: {
        score: number;
        totalOutstanding: number;
        totalCreditLimit: number;
        highRiskCount: number;
        avgDsoDays: number;
    };
}

export interface AiUsageQuota {
    current: number;
    used: number;
    limit: number;
    plan: string;
}

export interface AiQueryHistoryItem {
    id: string;
    sessionId: string;
    query: string;
    response: string;
    createdAt: string;
}
