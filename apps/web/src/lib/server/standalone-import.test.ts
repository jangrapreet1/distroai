import {
    parseCsvBufferToTable,
    previewOrdersTable,
    executeOrdersImport,
    previewKhataTable,
    executeKhataImport,
} from "./standalone-import";
import { getStandaloneStore } from "./standalone-store";

describe("standalone-import CSV parsers & execution", () => {
    it("parses customer khata summary CSV (Sunny Bhai format) cleanly and inherits missing dates", () => {
        const csv = [
            'Date,Goods Given to Sunny Bhai / Details,Amount (If...,Returned (...,Payment Received (...',
            '04-08-2026,"4 Packet Leveler — ₹210; 36 Box 2×4 — 576 × 38 = ₹21,888",22098,,',
            '21-08-2026,"16½ Return — 264 × 38 = ₹10,032",,10032,',
            '10-09-2026,"1 12×12 Manhole cover — ₹600",600,,',
            ',"3 Single tile — ₹600",600,,',
        ].join("\n");

        const table = parseCsvBufferToTable(csv);
        expect(table.headers.length).toBe(5);
        expect(table.rows.length).toBe(4);

        const base = getStandaloneStore();
        const store = {
            ...base,
            customers: [
                {
                    id: "cust-sunny",
                    name: "Sunny Bhai",
                    type: "RETAILER",
                    status: "ACTIVE",
                    isActive: true,
                    creditLimit: 50000,
                    outstandingAmount: 0,
                    paymentScore: 90,
                    totalOrders: 0,
                    createdAt: new Date().toISOString(),
                },
            ],
            transactions: [],
        };

        const khataPreview = previewKhataTable(store, "cust-sunny", table);
        expect(khataPreview.totalRows).toBe(4);
        expect(khataPreview.validCount).toBe(4);
        expect(khataPreview.validationResults[0].data.date).toBe("2026-08-04");
        expect(khataPreview.validationResults[0].data.saleAmount).toBe(22098);
        expect(khataPreview.validationResults[1].data.returnedAmount).toBe(10032);
        expect(khataPreview.validationResults[3].data.date).toBe("2026-09-10");
        expect(khataPreview.projectedBalance).toBe(13266);

        const execRes = executeKhataImport(
            store,
            "cust-sunny",
            khataPreview.validationResults.map((r) => r.data)
        );
        expect(execRes?.importedTransactionsCount).toBe(4);
        expect(store.customers[0].outstandingAmount).toBe(13266);
        expect(store.transactions.length).toBe(4);

        // Also verify Orders preview detects KHATA format and surfaces rows instead of 0 rows
        const ordersPreview = previewOrdersTable(store, table);
        expect(ordersPreview.totalRows).toBe(4);
        expect(ordersPreview.detectedFormat).toBe("KHATA");
    });

    it("parses and executes valid Orders CSV into orders, invoices, and customer balances", () => {
        const csv = [
            "Order No,Order Date,Party Name,Party Phone,Item Name,Qty,Rate,GST %",
            "ORD-101,29-11-2026,Sunny Bhai,9876543210,Roff Epoxy,2,3200,18",
        ].join("\n");

        const table = parseCsvBufferToTable(csv);
        const base = getStandaloneStore();
        const store = {
            ...base,
            customers: [] as typeof base.customers,
            products: [] as typeof base.products,
            orders: [] as typeof base.orders,
            invoices: [] as typeof base.invoices,
            transactions: [] as typeof base.transactions,
        };

        const preview = previewOrdersTable(store, table);
        expect(preview.totalRows).toBe(1);
        expect(preview.validCount).toBe(1);
        expect(preview.detectedFormat).toBe("ORDERS");

        const exec = executeOrdersImport(
            store,
            preview.validationResults.map((r) => r.data),
            { autoCreateCustomers: true }
        );
        expect(exec.createdOrders).toBe(1);
        expect(store.orders.length).toBe(1);
        expect(store.invoices.length).toBe(1);
        expect(store.customers.length).toBe(1);
        expect(store.orders[0].netAmount).toBe(7552);
    });
});
