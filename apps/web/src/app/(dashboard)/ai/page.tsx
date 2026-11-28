"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
    Package,
    Users,
    BarChart3,
    Clock,
    PanelLeft,
    Plus,
    ArrowUpRight,
    MessageSquare,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/stores/auth.store";
import apiClient from "@/lib/api-client";
import toast from "react-hot-toast";

const OfflineScanner = dynamic(
    () => import("@/components/Scanner/OfflineScanner").then((m) => m.OfflineScanner),
    { ssr: false }
);

import { ChatMessage } from "@/components/ai/chat-message";
import { ChatSidebar } from "@/components/ai/chat-sidebar";
import { ChatInput } from "@/components/ai/chat-input";
import { parseAIResponse, API_BASE } from "@/components/ai/ai-types";
import type { Message, ChatSession } from "@/components/ai/ai-types";

const PROMPT_TEMPLATES = [
    {
        category: "Inventory",
        icon: Package,
        prompt: "Which products will stock out this week?",
        outcome: "Low-stock SKUs, safety thresholds & suggested PO quantities",
    },
    {
        category: "Receivables",
        icon: Users,
        prompt: "Show me top 5 defaulters",
        outcome: "Highest open retailer balances & credit utilization",
    },
    {
        category: "Revenue",
        icon: BarChart3,
        prompt: "Compare sales this vs last month",
        outcome: "Period revenue trajectory & top-performing catalog SKUs",
    },
    {
        category: "Collections",
        icon: Clock,
        prompt: "Collection plan for today",
        outcome: "Prioritized UPI follow-up queue ranked by exposure",
    },
];

const QUICK_SLASHES = [
    { cmd: "/order list", label: "Recent orders" },
    { cmd: "/payment pending", label: "Pending dues" },
    { cmd: "/report today", label: "Daily summary" },
    { cmd: "/remind", label: "Payment follow-ups" },
];

function formatCompactINR(amount: number) {
    if (!Number.isFinite(amount)) return "₹0";
    return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

export default function AIPage() {
    const accessToken = useAuthStore((s) => s.accessToken);
    const user = useAuthStore((s) => s.user);
    const queryClient = useQueryClient();

    // Chat Session State
    const [sessions, setSessions] = useState<ChatSession[]>([]);
    const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
    const [input, setInput] = useState("");
    const [isStreaming, setIsStreaming] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    const mediaRecorder = useRef<MediaRecorder | null>(null);
    const audioChunks = useRef<Blob[]>([]);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [imageBase64, setImageBase64] = useState<string | null>(null);
    const [showScanner, setShowScanner] = useState(false);
    const [isLoadingHistory, setIsLoadingHistory] = useState(true);
    const [showHistoryMenu, setShowHistoryMenu] = useState(false);
    const [railCollapsed, setRailCollapsed] = useState(false);

    // Live ERP pulse metrics for grounded empty-state shortcuts
    const { data: dashSnapshot } = useQuery({
        queryKey: ["analytics", "dashboard"],
        queryFn: () => apiClient.get("/api/v1/analytics/dashboard").then((r) => r.data),
        retry: false,
        staleTime: 60_000,
    });
    const dash = dashSnapshot?.data ?? dashSnapshot ?? {};
    const todayRevenue = Number(dash?.today?.revenue ?? 0);
    const todayOrders = Number(dash?.today?.orders ?? 0);
    const totalOutstanding = Number(dash?.collections?.totalOutstanding ?? 0);
    const lowStockCount = Number(dash?.inventory?.lowStockCount ?? 0);

    const activeSession = useMemo(
        () => sessions.find((s) => s.id === activeSessionId),
        [sessions, activeSessionId]
    );
    const messages = activeSession?.messages || [];

    // Fetch history
    useEffect(() => {
        const fetchHistory = async () => {
            try {
                const res = await fetch(`${API_BASE}/ai/history`, {
                    headers: { Authorization: `Bearer ${accessToken}` },
                });
                if (res.ok) {
                    const json = await res.json();
                    const dataObj = json.data || json;
                    if (dataObj && Array.isArray(dataObj) && dataObj.length > 0) {
                        const sessionMap = new Map<string, ChatSession>();
                        for (const q of dataObj) {
                            const sid =
                                q.sessionId ||
                                `legacy-${new Date(q.createdAt).toISOString().split("T")[0]}`;
                            if (!sessionMap.has(sid)) {
                                sessionMap.set(sid, {
                                    id: sid,
                                    title:
                                        q.query.substring(0, 36) +
                                        (q.query.length > 36 ? "..." : ""),
                                    messages: [],
                                });
                            }
                            const s = sessionMap.get(sid)!;
                            s.messages.push({
                                role: "user",
                                content: q.query,
                                timestamp: new Date(q.createdAt),
                            });
                            if (!q.response) {
                                s.messages.push({
                                    role: "assistant",
                                    content: "This query didn't receive a response.",
                                    charts: [],
                                    tables: [],
                                    timestamp: new Date(q.createdAt),
                                    streaming: false,
                                    failed: true,
                                    originalQuery: q.query,
                                });
                            } else {
                                const parsed = parseAIResponse(q.response);
                                s.messages.push({
                                    role: "assistant",
                                    content: parsed.cleanText,
                                    charts: parsed.charts,
                                    tables: parsed.tables,
                                    askInputs: parsed.askInputs,
                                    timestamp: new Date(q.createdAt),
                                });
                            }
                        }
                        const sessionsArray = Array.from(sessionMap.values()).reverse();
                        setSessions(sessionsArray);
                    }
                }
            } catch (err) {
                console.error("Failed to fetch AI history", err);
            } finally {
                setIsLoadingHistory(false);
            }
        };
        if (accessToken) {
            fetchHistory();
        } else {
            setIsLoadingHistory(false);
        }
    }, [accessToken]);

    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTo({
                top: scrollRef.current.scrollHeight,
                behavior: "smooth",
            });
        }
    }, [messages]);

    const handleNewChat = () => {
        setActiveSessionId(null);
        setInput("");
    };

    const handleDeleteSession = (id: string) => {
        setSessions((prev) => prev.filter((s) => s.id !== id));
        if (activeSessionId === id) {
            setActiveSessionId(null);
        }
    };

    const sendMessage = useCallback(
        async (text: string) => {
            if ((!text.trim() && !imageBase64) || isStreaming) return;

            const finalQuery = text.trim() || "Look up this product";
            const currentSessionId = activeSessionId || `session-${Date.now()}`;

            if (!activeSessionId) {
                setActiveSessionId(currentSessionId);
                setSessions((prev) => [
                    {
                        id: currentSessionId,
                        title: finalQuery.substring(0, 38) + (finalQuery.length > 38 ? "..." : ""),
                        messages: [],
                    },
                    ...prev,
                ]);
            } else {
                setSessions((prev) =>
                    prev.map((s) =>
                        s.id === currentSessionId && s.title === "New Conversation"
                            ? { ...s, title: finalQuery.substring(0, 38) }
                            : s
                    )
                );
            }

            const userMsg: Message = {
                role: "user",
                content: finalQuery,
                image: imageBase64,
                timestamp: new Date(),
            };
            setSessions((prev) =>
                prev.map((s) =>
                    s.id === currentSessionId ? { ...s, messages: [...s.messages, userMsg] } : s
                )
            );
            setInput("");
            setIsStreaming(true);

            const placeholder: Message = {
                role: "assistant",
                content: "",
                streaming: true,
                charts: [],
                tables: [],
                timestamp: new Date(),
                originalQuery: finalQuery,
            };
            setSessions((prev) =>
                prev.map((s) =>
                    s.id === currentSessionId ? { ...s, messages: [...s.messages, placeholder] } : s
                )
            );

            try {
                const controller = new AbortController();
                let timeout = setTimeout(() => controller.abort(), 180000);

                const res = await fetch(`${API_BASE}/ai/query/stream`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${accessToken}`,
                    },
                    body: JSON.stringify({
                        query: finalQuery,
                        sessionId: currentSessionId,
                        ...(imageBase64 ? { image: imageBase64 } : {}),
                    }),
                    signal: controller.signal,
                });

                setImagePreview(null);
                setImageBase64(null);

                if (!res.ok) throw new Error(`HTTP ${res.status}`);

                const reader = res.body!.getReader();
                const decoder = new TextDecoder();
                let fullResponse = "";
                let streamBuffer = "";

                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    clearTimeout(timeout);
                    timeout = setTimeout(() => controller.abort(), 90000);
                    streamBuffer += decoder.decode(value, { stream: true });
                    const lines = streamBuffer.split("\n");
                    streamBuffer = lines.pop() ?? "";

                    for (const rawLine of lines) {
                        const line = rawLine.trim();
                        if (!line || !line.startsWith("data:")) continue;
                        try {
                            const jsonStr = line.replace(/^data:\s*/, "").trim();
                            if (!jsonStr) continue;
                            const data = JSON.parse(jsonStr);
                            if (data.error === "AI_QUOTA_EXCEEDED") {
                                setSessions((prev) =>
                                    prev.map((s) => {
                                        if (s.id !== currentSessionId) return s;
                                        const newMsgs = [...s.messages];
                                        newMsgs[newMsgs.length - 1] = {
                                            ...newMsgs[newMsgs.length - 1],
                                            content: data.token || "Monthly AI query limit reached.",
                                            streaming: false,
                                            failed: false,
                                        };
                                        return { ...s, messages: newMsgs };
                                    })
                                );
                                break;
                            }
                            if (data.error) {
                                setSessions((prev) =>
                                    prev.map((s) => {
                                        if (s.id !== currentSessionId) return s;
                                        const newMsgs = [...s.messages];
                                        newMsgs[newMsgs.length - 1] = {
                                            ...newMsgs[newMsgs.length - 1],
                                            content: data.token || "AI engine returned an error. Please retry.",
                                            streaming: false,
                                            failed: true,
                                            originalQuery: finalQuery,
                                        };
                                        return { ...s, messages: newMsgs };
                                    })
                                );
                                break;
                            }
                            if (data.token) {
                                fullResponse += data.token;
                                const parsed = parseAIResponse(fullResponse);
                                setSessions((prev) =>
                                    prev.map((s) => {
                                        if (s.id !== currentSessionId) return s;
                                        const newMsgs = [...s.messages];
                                        newMsgs[newMsgs.length - 1] = {
                                            ...newMsgs[newMsgs.length - 1],
                                            content: parsed.cleanText,
                                            charts: parsed.charts,
                                            tables: parsed.tables,
                                            askInputs: parsed.askInputs,
                                        };
                                        return { ...s, messages: newMsgs };
                                    })
                                );
                            }
                            if (data.done) break;
                        } catch {
                            // Ignore partial JSON frames
                        }
                    }
                }

                if (streamBuffer.trim().startsWith("data:")) {
                    try {
                        const data = JSON.parse(streamBuffer.trim().replace(/^data:\s*/, ""));
                        if (data.token) {
                            fullResponse += data.token;
                            const parsed = parseAIResponse(fullResponse);
                            setSessions((prev) =>
                                prev.map((s) => {
                                    if (s.id !== currentSessionId) return s;
                                    const newMsgs = [...s.messages];
                                    newMsgs[newMsgs.length - 1] = {
                                        ...newMsgs[newMsgs.length - 1],
                                        content: parsed.cleanText,
                                        charts: parsed.charts,
                                        tables: parsed.tables,
                                        askInputs: parsed.askInputs,
                                    };
                                    return { ...s, messages: newMsgs };
                                })
                            );
                        }
                    } catch {
                        // Ignore trailing incomplete frame
                    }
                }

                clearTimeout(timeout);
                setSessions((prev) =>
                    prev.map((s) => {
                        if (s.id !== currentSessionId) return s;
                        const newMsgs = [...s.messages];
                        newMsgs[newMsgs.length - 1] = {
                            ...newMsgs[newMsgs.length - 1],
                            streaming: false,
                        };
                        return { ...s, messages: newMsgs };
                    })
                );
                queryClient.invalidateQueries({ queryKey: ["ai", "usage"] });
            } catch (err: unknown) {
                const isTimeout = err instanceof Error && err.name === "AbortError";
                const errMsg = err instanceof Error ? err.message : "Request failed";
                setSessions((prev) =>
                    prev.map((s) => {
                        if (s.id !== currentSessionId) return s;
                        const newMsgs = [...s.messages];
                        newMsgs[newMsgs.length - 1] = {
                            ...newMsgs[newMsgs.length - 1],
                            content: isTimeout
                                ? "Request timed out. Please try again."
                                : `Error: ${errMsg}. Please try again.`,
                            streaming: false,
                            failed: true,
                            originalQuery: finalQuery,
                        };
                        return { ...s, messages: newMsgs };
                    })
                );
            } finally {
                setIsStreaming(false);
            }
        },
        [isStreaming, accessToken, imageBase64, activeSessionId, queryClient]
    );

    const handleImageSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            toast.error("Please select an image file.");
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            toast.error("Image must be under 10MB.");
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            const base64 = reader.result as string;
            setImagePreview(URL.createObjectURL(file));
            setImageBase64(base64);
        };
        reader.readAsDataURL(file);
        e.target.value = "";
    }, []);

    const toggleRecording = useCallback(async () => {
        if (isRecording) {
            mediaRecorder.current?.stop();
            setIsRecording(false);
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mr = new MediaRecorder(stream, { mimeType: "audio/webm" });
            audioChunks.current = [];
            mr.ondataavailable = (e) => {
                if (e.data.size > 0) audioChunks.current.push(e.data);
            };
            mr.onstop = async () => {
                const audioBlob = new Blob(audioChunks.current, { type: "audio/webm" });
                stream.getTracks().forEach((t) => t.stop());
                const currentSessionId = activeSessionId || `session-${Date.now()}`;
                if (!activeSessionId) {
                    setActiveSessionId(currentSessionId);
                    setSessions((prev) => [
                        { id: currentSessionId, title: "Voice Query", messages: [] },
                        ...prev,
                    ]);
                }
                const formData = new FormData();
                formData.append("audio", audioBlob, "voice.webm");
                if (currentSessionId) formData.append("sessionId", currentSessionId);
                setIsStreaming(true);
                const userMsg: Message = {
                    role: "user",
                    content: "Voice query...",
                    timestamp: new Date(),
                };
                const aiMsg: Message = {
                    role: "assistant",
                    content: "",
                    streaming: true,
                    charts: [],
                    tables: [],
                    timestamp: new Date(),
                };
                setSessions((prev) =>
                    prev.map((s) =>
                        s.id === currentSessionId
                            ? { ...s, messages: [...s.messages, userMsg, aiMsg] }
                            : s
                    )
                );
                try {
                    const res = await fetch(`${API_BASE}/ai/voice-query`, {
                        method: "POST",
                        headers: { Authorization: `Bearer ${accessToken}` },
                        body: formData,
                    });
                    const data = await res.json();
                    const parsed = parseAIResponse(data.response || "");
                    setSessions((prev) =>
                        prev.map((s) => {
                            if (s.id !== currentSessionId) return s;
                            const newMsgs = [...s.messages];
                            newMsgs[newMsgs.length - 2] = {
                                ...newMsgs[newMsgs.length - 2],
                                content: `"${data.transcription || "Voice note"}"`,
                            };
                            newMsgs[newMsgs.length - 1] = {
                                ...newMsgs[newMsgs.length - 1],
                                content: parsed.cleanText,
                                charts: parsed.charts,
                                tables: parsed.tables,
                                streaming: false,
                            };
                            return { ...s, messages: newMsgs };
                        })
                    );
                    queryClient.invalidateQueries({ queryKey: ["ai", "usage"] });
                } catch {
                    setSessions((prev) =>
                        prev.map((s) => {
                            if (s.id !== currentSessionId) return s;
                            const newMsgs = [...s.messages];
                            newMsgs[newMsgs.length - 1] = {
                                ...newMsgs[newMsgs.length - 1],
                                content: "Unable to process voice query.",
                                streaming: false,
                            };
                            return { ...s, messages: newMsgs };
                        })
                    );
                } finally {
                    setIsStreaming(false);
                }
            };
            mr.start();
            mediaRecorder.current = mr;
            setIsRecording(true);
        } catch {
            toast.error("Microphone permission denied.");
        }
    }, [isRecording, accessToken, activeSessionId, queryClient]);

    return (
        <div className="flex h-[calc(100dvh-3.5rem)] gap-0 -m-3 sm:-m-4 lg:-m-6 relative overflow-hidden">
            {showScanner && <OfflineScanner onClose={() => setShowScanner(false)} />}

            <ChatSidebar
                sessions={sessions}
                activeSessionId={activeSessionId}
                showHistoryMenu={showHistoryMenu}
                collapsed={railCollapsed}
                onSelectSession={setActiveSessionId}
                onNewChat={handleNewChat}
                onDeleteSession={handleDeleteSession}
                onCloseMenu={() => setShowHistoryMenu(false)}
            />

            {/* Main Copilot Workspace */}
            <div className="flex-1 flex flex-col min-w-0 bg-[var(--bg-primary)]">
                {/* Slim Contextual Workspace Bar */}
                <div className="h-12 px-4 sm:px-6 border-b border-[var(--border)] bg-[var(--bg-primary)] flex items-center justify-between gap-4 shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <button
                            type="button"
                            onClick={() => setShowHistoryMenu(true)}
                            aria-label="Open thread history"
                            className="lg:hidden p-1.5 -ml-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition"
                        >
                            <MessageSquare size={16} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setRailCollapsed((v) => !v)}
                            aria-label={railCollapsed ? "Expand thread sidebar" : "Collapse thread sidebar"}
                            title={railCollapsed ? "Show threads" : "Hide threads"}
                            className="hidden lg:inline-flex p-1.5 -ml-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition"
                        >
                            <PanelLeft size={16} />
                        </button>
                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                            {activeSession?.title || "New conversation"}
                        </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                        <div className="hidden md:flex items-center gap-2 text-xs text-[var(--text-muted)]">
                            <span>Live ERP Data</span>
                            <span aria-hidden="true">·</span>
                            <span>Inventory</span>
                            <span aria-hidden="true">·</span>
                            <span>Receivables</span>
                            <span aria-hidden="true">·</span>
                            <span>Orders</span>
                        </div>
                        {messages.length > 0 && (
                            <button
                                type="button"
                                onClick={handleNewChat}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--border)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition whitespace-nowrap shrink-0"
                            >
                                <Plus size={13} />
                                <span>New chat</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Conversation Area or Grounded Empty State */}
                {isLoadingHistory ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-8">
                        <div className="w-full max-w-3xl space-y-4">
                            <div className="h-7 w-64 rounded-lg skeleton mx-auto" />
                            <div className="h-4 w-80 rounded-md skeleton mx-auto" />
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4">
                                <div className="h-24 rounded-xl skeleton" />
                                <div className="h-24 rounded-xl skeleton" />
                                <div className="h-24 rounded-xl skeleton" />
                                <div className="h-24 rounded-xl skeleton" />
                            </div>
                        </div>
                    </div>
                ) : messages.length === 0 ? (
                    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-10 flex flex-col">
                        <div className="w-full max-w-3xl mx-auto my-auto space-y-6">
                            {/* Editorial Header */}
                            <div className="space-y-2">
                                <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
                                    Distribution Intelligence
                                </p>
                                <h1
                                    className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--text-primary)]"
                                    style={{ textWrap: "balance" }}
                                >
                                    {user?.firstName
                                        ? `What would you like to inspect, ${user.firstName}?`
                                        : "Ask anything about your distribution operations"}
                                </h1>
                                <p className="text-sm text-[var(--text-secondary)] max-w-xl leading-relaxed">
                                    Query live inventory, retailer credit risk, sales velocity, and GST collections in plain English or Hinglish.
                                </p>
                            </div>

                            {/* Live Business Pulse Strip (Single-Elevation Hairline Grid, Clickable) */}
                            <div className="grid grid-cols-1 sm:grid-cols-3 border border-[var(--border)] rounded-xl overflow-hidden bg-[var(--bg-secondary)]/40 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)]">
                                <button
                                    type="button"
                                    onClick={() => sendMessage("Compare sales this vs last month")}
                                    className="px-4 py-3.5 text-left hover:bg-[var(--bg-secondary)] transition-colors group"
                                >
                                    <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                                        <span>Today&apos;s Revenue</span>
                                        <ArrowUpRight
                                            size={13}
                                            className="opacity-0 group-hover:opacity-100 text-blue-600 dark:text-blue-400 transition-opacity"
                                        />
                                    </div>
                                    <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                                        {formatCompactINR(todayRevenue)}
                                    </p>
                                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                                        {todayOrders} {todayOrders === 1 ? "order" : "orders"} booked today
                                    </p>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => sendMessage("Show me top 5 defaulters")}
                                    className="px-4 py-3.5 text-left hover:bg-[var(--bg-secondary)] transition-colors group"
                                >
                                    <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                                        <span>Receivables Due</span>
                                        <ArrowUpRight
                                            size={13}
                                            className="opacity-0 group-hover:opacity-100 text-blue-600 dark:text-blue-400 transition-opacity"
                                        />
                                    </div>
                                    <p className="mt-1 text-lg font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                                        {formatCompactINR(totalOutstanding)}
                                    </p>
                                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                        Inspect credit exposure
                                    </p>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => sendMessage("Which products will stock out this week?")}
                                    className="px-4 py-3.5 text-left hover:bg-[var(--bg-secondary)] transition-colors group"
                                >
                                    <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                                        <span>Low-Stock SKUs</span>
                                        <ArrowUpRight
                                            size={13}
                                            className="opacity-0 group-hover:opacity-100 text-blue-600 dark:text-blue-400 transition-opacity"
                                        />
                                    </div>
                                    <p
                                        className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                                            lowStockCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-[var(--text-primary)]"
                                        }`}
                                    >
                                        {lowStockCount} {lowStockCount === 1 ? "SKU" : "SKUs"}
                                    </p>
                                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                        {lowStockCount > 0 ? "Below reorder threshold" : "All SKUs healthy"}
                                    </p>
                                </button>
                            </div>

                            {/* Curated 2x2 Action Prompts */}
                            <div className="space-y-3">
                                <p className="text-xs font-medium text-[var(--text-muted)]">
                                    Suggested analyses
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {PROMPT_TEMPLATES.map((item) => {
                                        const Icon = item.icon;
                                        return (
                                            <button
                                                key={item.prompt}
                                                type="button"
                                                onClick={() => sendMessage(item.prompt)}
                                                className="group flex flex-col justify-start gap-2.5 p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border)] hover:border-blue-500/40 hover:bg-[var(--bg-secondary)]/60 text-left transition-all duration-150"
                                            >
                                                <div className="w-full flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                                                    <span className="inline-flex items-center gap-1.5 font-medium">
                                                        <Icon size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                                                        <span>{item.category}</span>
                                                    </span>
                                                    <ArrowUpRight
                                                        size={14}
                                                        className="text-[var(--text-muted)] group-hover:text-blue-600 dark:group-hover:text-blue-400 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
                                                    />
                                                </div>
                                                <div>
                                                    <p className="text-sm font-medium text-[var(--text-primary)] leading-snug">
                                                        {item.prompt}
                                                    </p>
                                                    <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                                                        {item.outcome}
                                                    </p>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Quiet Inline Slash Command Shortcuts */}
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs text-[var(--text-muted)]">
                                <span className="mr-1">Quick commands:</span>
                                {QUICK_SLASHES.map((s) => (
                                    <button
                                        key={s.cmd}
                                        type="button"
                                        onClick={() => sendMessage(s.cmd)}
                                        className="inline-flex items-center gap-1.5 hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                    >
                                        <span className="font-mono text-blue-600 dark:text-blue-400 font-medium">
                                            {s.cmd}
                                        </span>
                                        <span aria-hidden="true">·</span>
                                        <span>{s.label}</span>
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                ) : (
                    <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
                        <div className="max-w-3xl mx-auto space-y-6">
                            {messages.map((m, i) => (
                                <ChatMessage
                                    key={i}
                                    message={m}
                                    onRetry={sendMessage}
                                    onSelectInput={sendMessage}
                                />
                            ))}
                        </div>
                    </div>
                )}

                <ChatInput
                    input={input}
                    onInputChange={setInput}
                    onSend={sendMessage}
                    isStreaming={isStreaming}
                    imagePreview={imagePreview}
                    imageBase64={imageBase64}
                    onImageSelect={handleImageSelect}
                    onClearImage={() => {
                        setImagePreview(null);
                        setImageBase64(null);
                    }}
                    onToggleRecording={toggleRecording}
                    isRecording={isRecording}
                    onShowScanner={() => setShowScanner(true)}
                />
            </div>
        </div>
    );
}
