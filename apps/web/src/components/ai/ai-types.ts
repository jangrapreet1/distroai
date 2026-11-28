import type { LucideIcon } from "lucide-react";
import { ShoppingCart, CreditCard, UserCheck, FileText, Bell } from "lucide-react";

// ── Types ──
export interface Message {
    role: "user" | "assistant";
    content: string;
    image?: string | null;
    streaming?: boolean;
    charts?: ChartSpec[];
    tables?: TableSpec[];
    askInputs?: AskInputSpec[];
    timestamp: Date;
    failed?: boolean;
    originalQuery?: string;
}
export interface AskInputSpec { step: string; title: string; options: string[] }
export interface ChartDataPoint { name: string; value: number; [key: string]: string | number }
export interface ChartSpec { type: "bar" | "line" | "pie"; title: string; data: ChartDataPoint[] }
export interface TableSpec { headers: string[]; rows: Array<Array<string | number | boolean | null>> }

export interface ChatSession {
    id: string;
    title: string;
    messages: Message[];
}

// ── Slash Commands ──
export interface SlashCommand {
    command: string;
    label: string;
    description: string;
    icon: LucideIcon;
    prompt: string;
    subCommands?: { command: string; label: string; prompt: string }[];
}

export const SLASH_COMMANDS: SlashCommand[] = [
    {
        command: "/order",
        label: "Order",
        description: "Create, list, or manage orders",
        icon: ShoppingCart,
        prompt: "/order new",
        subCommands: [
            { command: "/order new", label: "New Order", prompt: "/order new" },
            { command: "/order list", label: "Recent Orders", prompt: "/order list" },
            { command: "/order cancel", label: "Cancel Order", prompt: "/order cancel" },
        ],
    },
    {
        command: "/payment",
        label: "Payment",
        description: "Record payments or check dues",
        icon: CreditCard,
        prompt: "/payment collect",
        subCommands: [
            { command: "/payment collect", label: "Collect Payment", prompt: "/payment collect" },
            { command: "/payment pending", label: "Pending Dues", prompt: "/payment pending" },
        ],
    },
    {
        command: "/customer",
        label: "Customer",
        description: "Look up a customer's ledger & balance",
        icon: UserCheck,
        prompt: "/customer",
    },
    {
        command: "/report",
        label: "Report",
        description: "Daily or weekly business summary",
        icon: FileText,
        prompt: "/report today",
        subCommands: [
            { command: "/report today", label: "Today's Summary", prompt: "/report today" },
            { command: "/report week", label: "Weekly Report", prompt: "/report week" },
            { command: "/report top", label: "Top Selling SKUs", prompt: "/report top" },
        ],
    },
    {
        command: "/remind",
        label: "Remind",
        description: "Payment follow-up for defaulters",
        icon: Bell,
        prompt: "/remind",
    },
];


export const API_BASE = "/api/v1";
export const COLORS = ["#2563eb", "#10b981", "#f59e0b", "#6366f1", "#ef4444"];

// ── Parser ──
export function parseAIResponse(text: string): { cleanText: string; charts: ChartSpec[]; tables: TableSpec[]; askInputs: AskInputSpec[] } {
    const chartRegex = /<chart type="(.*?)" title="(.*?)">([\s\S]*?)<\/chart>/g;
    const tableRegex = /<table headers="(.*?)">([\s\S]*?)<\/table>/g;
    const askInputRegex = /<ask_input step="(.*?)" title="(.*?)">([\s\S]*?)<\/ask_input>/g;

    const charts: ChartSpec[] = [];
    const tables: TableSpec[] = [];
    const askInputs: AskInputSpec[] = [];

    for (const match of text.matchAll(chartRegex)) {
        try {
            const rawType = match[1];
            const chartType: ChartSpec["type"] =
                rawType === "line" || rawType === "pie" ? rawType : "bar";
            charts.push({ type: chartType, title: match[2], data: JSON.parse(match[3]) as ChartDataPoint[] });
        } catch { }
    }
    for (const match of text.matchAll(tableRegex)) {
        try { tables.push({ headers: match[1].split(","), rows: JSON.parse(match[2]) }); } catch { }
    }
    for (const match of text.matchAll(askInputRegex)) {
        try { askInputs.push({ step: match[1], title: match[2], options: JSON.parse(match[3]) }); } catch { }
    }
    // Strip any raw XML tags that shouldn't be shown to users
    const toolCallRegex = /<\/?tool_call[^>]*>/g;
    const thinkRegex = /<\/?think[^>]*>/g;
    const cleanText = text
        .replace(chartRegex, "")
        .replace(tableRegex, "")
        .replace(askInputRegex, "")
        .replace(toolCallRegex, "")
        .replace(thinkRegex, "")
        .trim();
    return { cleanText, charts, tables, askInputs };
}

export function getLoadingStatusLabel(query?: string): string {
    const q = (query ?? "").trim().toLowerCase();
    if (q.startsWith("/order new")) return "Preparing new order workflow...";
    if (q.startsWith("/order cancel")) return "Loading orders to cancel...";
    if (q.startsWith("/order")) return "Loading recent orders...";
    if (q.startsWith("/payment collect")) return "Preparing payment collection...";
    if (q.startsWith("/payment")) return "Checking pending dues & payments...";
    if (q.startsWith("/customer")) return "Looking up customer ledger...";
    if (q.startsWith("/remind")) return "Preparing payment reminders...";
    if (q.startsWith("/report")) return "Compiling business report...";
    if (q.includes("stock") || q.includes("inventory") || q.includes("sku")) {
        return "Checking live inventory...";
    }
    if (q.includes("due") || q.includes("defaulter") || q.includes("collection") || q.includes("ledger")) {
        return "Checking customer receivables...";
    }
    return "Thinking...";
}

