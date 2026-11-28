"use client";

import { useState, useMemo } from "react";
import { Plus, MessageSquare, Search, Trash2, X } from "lucide-react";
import type { ChatSession } from "./ai-types";
import { useAiUsage } from "@/hooks/api-hooks";

function AiUsageMeter() {
    const { data: usage, isLoading } = useAiUsage();
    if (isLoading || !usage) return null;

    const raw = usage as { current?: number; used?: number; limit?: number; plan?: string };
    const limit = Number(raw.limit ?? 500);
    if (!limit || limit <= 0) return null;

    const current = Number(raw.current ?? raw.used ?? 0);
    const percentage = Math.min(Math.max((current / limit) * 100, 0), 100);
    const isNearingLimit = percentage >= 85;

    return (
        <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-secondary)]">
            <div className="flex items-baseline justify-between gap-2 mb-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">Monthly Usage</span>
                <span
                    className={`text-xs font-mono tabular-nums ${
                        isNearingLimit ? "text-[var(--red)] font-semibold" : "text-[var(--text-primary)] font-medium"
                    }`}
                >
                    {current.toLocaleString("en-IN")}
                    <span className="text-[var(--text-muted)]"> / {limit.toLocaleString("en-IN")}</span>
                </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--border)] overflow-hidden">
                <div
                    className={`h-full rounded-full transition-all duration-300 ${
                        isNearingLimit ? "bg-[var(--red)]" : "bg-blue-600 dark:bg-blue-500"
                    }`}
                    style={{ width: `${Math.max(percentage, current > 0 ? 3 : 0)}%` }}
                />
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                {Math.max(limit - current, 0).toLocaleString("en-IN")} queries remaining this cycle
            </p>
        </div>
    );
}

interface ChatSidebarProps {
    sessions: ChatSession[];
    activeSessionId: string | null;
    showHistoryMenu: boolean;
    collapsed?: boolean;
    onSelectSession: (id: string) => void;
    onNewChat: () => void;
    onDeleteSession?: (id: string) => void;
    onCloseMenu: () => void;
}

export function ChatSidebar({
    sessions,
    activeSessionId,
    showHistoryMenu,
    collapsed = false,
    onSelectSession,
    onNewChat,
    onDeleteSession,
    onCloseMenu,
}: ChatSidebarProps) {
    const [search, setSearch] = useState("");

    const filteredSessions = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return sessions;
        return sessions.filter((s) => s.title.toLowerCase().includes(q));
    }, [sessions, search]);

    return (
        <>
            {/* Mobile History Overlay */}
            {showHistoryMenu && (
                <div
                    className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] lg:hidden"
                    onClick={onCloseMenu}
                />
            )}

            {/* Left Thread Rail */}
            <aside
                aria-label="Conversation history"
                className={`absolute lg:relative top-0 left-0 h-full z-50 flex flex-col border-r border-[var(--border)] bg-[var(--bg-secondary)] shrink-0 transition-all duration-200 ${
                    showHistoryMenu ? "translate-x-0 w-72" : "-translate-x-full w-72 lg:translate-x-0"
                } ${collapsed ? "lg:w-0 lg:overflow-hidden lg:border-r-0" : "lg:w-[264px]"}`}
            >
                {/* Rail Header */}
                <div className="p-4 border-b border-[var(--border)] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-2 min-w-0">
                            <h2 className="text-sm font-semibold text-[var(--text-primary)] tracking-tight">
                                Threads
                            </h2>
                            {sessions.length > 0 && (
                                <span className="text-xs text-[var(--text-muted)] tabular-nums">
                                    · {sessions.length}
                                </span>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={onCloseMenu}
                            aria-label="Close thread history"
                            className="lg:hidden p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] transition"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={() => {
                            onNewChat();
                            onCloseMenu();
                        }}
                        className="flex items-center justify-center gap-2 w-full py-2 px-3 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.99] transition whitespace-nowrap shrink-0"
                    >
                        <Plus size={15} />
                        <span>New chat</span>
                    </button>

                    {sessions.length > 2 && (
                        <div className="relative">
                            <Search
                                size={13}
                                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none"
                            />
                            <input
                                type="text"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Filter threads..."
                                aria-label="Filter threads"
                                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none transition"
                            />
                        </div>
                    )}
                </div>

                {/* Thread List */}
                <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
                    {filteredSessions.length === 0 ? (
                        <div className="px-3 py-10 text-center">
                            <div className="w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-muted)] flex items-center justify-center mx-auto mb-3">
                                <MessageSquare size={16} />
                            </div>
                            <p className="text-xs font-medium text-[var(--text-secondary)]">
                                {search.trim() ? "No matching threads" : "No conversations yet"}
                            </p>
                            <p className="text-[11px] text-[var(--text-muted)] mt-1 leading-relaxed">
                                {search.trim()
                                    ? "Try a different keyword."
                                    : "Ask about stockouts, receivables, or sales to start a thread."}
                            </p>
                        </div>
                    ) : (
                        filteredSessions.map((s) => {
                            const isActive = activeSessionId === s.id;
                            const msgCount = s.messages.length;
                            return (
                                <div
                                    key={s.id}
                                    className={`group relative flex items-center rounded-lg border transition ${
                                        isActive
                                            ? "bg-[var(--bg-card)] border-[var(--border)] text-[var(--text-primary)]"
                                            : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-card-hover)] hover:text-[var(--text-primary)]"
                                    }`}
                                >
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onSelectSession(s.id);
                                            onCloseMenu();
                                        }}
                                        className="flex-1 min-w-0 text-left px-3 py-2.5"
                                        title={s.title}
                                    >
                                        <p className={`text-xs truncate ${isActive ? "font-semibold" : "font-medium"}`}>
                                            {s.title}
                                        </p>
                                        <p className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                                            {msgCount} {msgCount === 1 ? "message" : "messages"}
                                        </p>
                                    </button>
                                    {onDeleteSession && (
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onDeleteSession(s.id);
                                            }}
                                            aria-label={`Delete thread ${s.title}`}
                                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 mr-1.5 p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--red)] hover:bg-red-500/10 transition"
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>

                <AiUsageMeter />
            </aside>
        </>
    );
}
