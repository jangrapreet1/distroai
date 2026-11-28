"use client";

import { useState } from "react";
import { RefreshCw, X, ChevronRight, PenLine, Copy, Check } from "lucide-react";
import {
    BarChart,
    Bar,
    LineChart,
    Line,
    PieChart,
    Pie,
    Cell,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
} from "recharts";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Message, ChartSpec, TableSpec, AskInputSpec } from "./ai-types";
import { COLORS, getLoadingStatusLabel } from "./ai-types";

const TOOLTIP_STYLE = {
    backgroundColor: "var(--tooltip-bg)",
    border: "1px solid var(--tooltip-border)",
    borderRadius: "8px",
    fontSize: "12px",
    color: "var(--tooltip-text)",
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.2)",
};

function InlineChart({ spec }: { spec: ChartSpec }) {
    if (spec.type === "pie") {
        return (
            <div className="mt-4 p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50">
                <p className="text-xs font-semibold text-[var(--text-primary)] mb-3">{spec.title}</p>
                <ResponsiveContainer width="100%" height={190}>
                    <PieChart>
                        <Pie
                            data={spec.data}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={42}
                            outerRadius={68}
                            paddingAngle={2}
                        >
                            {spec.data.map((_, i) => (
                                <Cell key={i} fill={COLORS[i % COLORS.length]} />
                            ))}
                        </Pie>
                        <Tooltip contentStyle={TOOLTIP_STYLE} />
                    </PieChart>
                </ResponsiveContainer>
            </div>
        );
    }

    const ChartComp = spec.type === "line" ? LineChart : BarChart;
    const DataComp =
        spec.type === "line" ? (
            <Line
                type="monotone"
                dataKey="value"
                name="Value"
                stroke="#2563eb"
                strokeWidth={2.25}
                dot={{ r: 3.5, fill: "#2563eb", strokeWidth: 0 }}
                activeDot={{ r: 5 }}
            />
        ) : (
            <Bar dataKey="value" name="Value" fill="#2563eb" radius={[5, 5, 0, 0]} maxBarSize={44} />
        );

    return (
        <div className="mt-4 p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50">
            <p className="text-xs font-semibold text-[var(--text-primary)] mb-3">{spec.title}</p>
            <ResponsiveContainer width="100%" height={190}>
                <ChartComp data={spec.data} margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                    <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                        axisLine={false}
                        tickLine={false}
                    />
                    <YAxis
                        tick={{ fontSize: 11, fill: "var(--text-muted)" }}
                        axisLine={false}
                        tickLine={false}
                    />
                    <Tooltip
                        contentStyle={TOOLTIP_STYLE}
                        itemStyle={{ color: "var(--tooltip-text)", fontWeight: 500 }}
                        formatter={(val) =>
                            typeof val === "number" ? val.toLocaleString("en-IN") : String(val ?? "")
                        }
                        cursor={{ fill: "rgba(37, 99, 235, 0.08)" }}
                    />
                    {DataComp}
                </ChartComp>
            </ResponsiveContainer>
        </div>
    );
}

function isNumericCell(val: string) {
    return /^[₹$€£+\-]?[\d,.]+(%| units| cases| bags| pcs| kg| L)?$/i.test(val.trim());
}

function InlineTable({ spec }: { spec: TableSpec }) {
    return (
        <div className="mt-4 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--bg-primary)] max-w-full">
            <table className="text-xs min-w-[480px] w-full border-collapse">
                <thead>
                    <tr className="bg-[var(--bg-secondary)] border-b border-[var(--border)]">
                        {spec.headers.map((h, i) => (
                            <th
                                key={i}
                                className="px-3 py-2 text-left font-semibold text-[var(--text-secondary)] whitespace-nowrap"
                            >
                                {h}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {spec.rows.map((row, i) => (
                        <tr
                            key={i}
                            className="border-t border-[var(--border)] hover:bg-[var(--bg-secondary)]/60 transition-colors"
                        >
                            {(Array.isArray(row) ? row : Object.values(row)).map((cell: unknown, j) => {
                                const text = String(cell ?? "");
                                const numeric = isNumericCell(text);
                                return (
                                    <td
                                        key={j}
                                        className={`px-3 py-2 whitespace-nowrap ${
                                            j === 0
                                                ? "font-medium text-[var(--text-primary)]"
                                                : "text-[var(--text-secondary)]"
                                        } ${numeric ? "font-mono tabular-nums" : ""}`}
                                    >
                                        {text}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function InteractiveInputCard({
    spec,
    onSelect,
}: {
    spec: AskInputSpec;
    onSelect: (opt: string) => void;
}) {
    const [dismissed, setDismissed] = useState(false);
    if (dismissed) return null;

    const fallbackOptIndex = spec.options.findIndex(
        (o) => o.toLowerCase().includes("manually") || o.toLowerCase().includes("something else")
    );
    const mainOptions =
        fallbackOptIndex >= 0 ? spec.options.filter((_, i) => i !== fallbackOptIndex) : spec.options;
    const fallbackOpt = fallbackOptIndex >= 0 ? spec.options[fallbackOptIndex] : null;

    return (
        <div className="mt-4 bg-[var(--bg-card)] border border-[var(--border)] rounded-xl overflow-hidden w-full max-w-md">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-secondary)]">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">{spec.title}</h3>
                <div className="flex items-center gap-2 text-[var(--text-muted)] text-xs tabular-nums">
                    {spec.step && <span>{spec.step}</span>}
                    <button
                        type="button"
                        onClick={() => setDismissed(true)}
                        aria-label="Dismiss selection card"
                        className="p-1 rounded-md hover:text-[var(--text-primary)] hover:bg-[var(--bg-card-hover)] transition"
                    >
                        <X size={14} />
                    </button>
                </div>
            </div>
            <div className="p-2 space-y-1 border-b border-[var(--border)]">
                {mainOptions.map((opt, i) => (
                    <button
                        key={i}
                        type="button"
                        onClick={() => onSelect(opt)}
                        className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg hover:bg-[var(--bg-secondary)] transition text-left group"
                    >
                        <div className="flex items-center gap-3 min-w-0">
                            <span className="flex items-center justify-center w-6 h-6 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] text-xs font-mono tabular-nums shrink-0">
                                {i + 1}
                            </span>
                            <span className="text-sm text-[var(--text-primary)] truncate">{opt}</span>
                        </div>
                        <ChevronRight
                            size={15}
                            className="text-[var(--text-muted)] opacity-0 group-hover:opacity-100 transition shrink-0"
                        />
                    </button>
                ))}
            </div>
            <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--bg-secondary)]/40">
                {fallbackOpt ? (
                    <button
                        type="button"
                        onClick={() => onSelect(fallbackOpt)}
                        className="flex items-center gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition text-xs px-2 py-1.5 rounded-md hover:bg-[var(--bg-secondary)]"
                    >
                        <PenLine size={12} />
                        <span>{fallbackOpt}</span>
                    </button>
                ) : (
                    <div />
                )}
                <button
                    type="button"
                    onClick={() => onSelect("Skip")}
                    className="px-3 py-1.5 rounded-lg border border-[var(--border)] text-[var(--text-secondary)] text-xs font-medium hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] transition"
                >
                    Skip
                </button>
            </div>
        </div>
    );
}

function formatMessageTime(ts?: Date) {
    if (!ts) return "";
    try {
        return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    } catch {
        return "";
    }
}

export function ChatMessage({
    message,
    onRetry,
    onSelectInput,
}: {
    message: Message;
    onRetry: (query: string) => void;
    onSelectInput: (opt: string) => void;
}) {
    const [copied, setCopied] = useState(false);

    const handleCopy = async () => {
        if (!message.content) return;
        let success = false;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(message.content);
                success = true;
            }
        } catch {
            // Fallback for sandboxed iframes where Clipboard API writeText is blocked
        }
        if (!success) {
            try {
                const ta = document.createElement("textarea");
                ta.value = message.content;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                success = document.execCommand("copy");
                document.body.removeChild(ta);
            } catch {
                // Ignore if clipboard access is completely unavailable
            }
        }
        if (success) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        }
    };

    if (message.role === "user") {
        return (
            <div className="flex justify-end">
                <div className="max-w-[88%] sm:max-w-[78%] space-y-1">
                    <div className="rounded-2xl rounded-tr-sm px-4 py-3 text-sm leading-relaxed bg-blue-600 text-white">
                        {message.image && (
                            <img
                                src={message.image}
                                alt="Uploaded attachment"
                                className="max-w-[200px] rounded-lg mb-2.5 object-cover border border-white/20"
                            />
                        )}
                        <div className="whitespace-pre-wrap">{message.content}</div>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] text-right pr-1 tabular-nums">
                        {formatMessageTime(message.timestamp)}
                    </p>
                </div>
            </div>
        );
    }

    return (
        <div className="group flex items-start gap-3.5">
            {/* Compact Brand Mark */}
            <div
                aria-hidden="true"
                className="w-7 h-7 rounded-lg border border-blue-500/25 bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0 mt-0.5 text-xs font-bold"
            >
                D
            </div>

            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1.5 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">DistroAI Copilot</span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                    <span className="text-[var(--text-muted)] tabular-nums">
                        {formatMessageTime(message.timestamp)}
                    </span>
                </div>

                <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 sm:px-5 py-4 text-sm leading-relaxed text-[var(--text-primary)]">
                    <div className="ai-markdown-content overflow-hidden">
                        <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={{
                                table: ({ ...props }) => (
                                    <div className="overflow-x-auto my-3 border border-[var(--border)] rounded-lg bg-[var(--bg-primary)] max-w-full">
                                        <table
                                            className="w-full text-left border-collapse bg-transparent min-w-[440px]"
                                            {...props}
                                        />
                                    </div>
                                ),
                                th: ({ ...props }) => (
                                    <th
                                        className="px-3 py-2 font-semibold text-xs border-b border-[var(--border)] text-[var(--text-secondary)] whitespace-nowrap bg-[var(--bg-secondary)]"
                                        {...props}
                                    />
                                ),
                                td: ({ ...props }) => (
                                    <td
                                        className="px-3 py-2 text-xs border-b border-[var(--border)]/60 text-[var(--text-secondary)] whitespace-nowrap tabular-nums"
                                        {...props}
                                    />
                                ),
                            }}
                        >
                            {message.content}
                        </ReactMarkdown>
                    </div>

                    {message.streaming && !message.content && (
                        <div className="flex items-center gap-1.5 py-1 text-xs text-[var(--text-muted)]">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce" style={{ animationDelay: "0ms" }} />
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce" style={{ animationDelay: "150ms" }} />
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-bounce" style={{ animationDelay: "300ms" }} />
                            <span className="ml-1.5">{getLoadingStatusLabel(message.originalQuery)}</span>
                        </div>
                    )}

                    {message.streaming && message.content && (
                        <span className="inline-block w-1.5 h-4 bg-blue-600 animate-pulse ml-1 align-middle rounded-xs" />
                    )}

                    {(message.charts || []).map((c, ci) => (
                        <InlineChart key={ci} spec={c} />
                    ))}
                    {(message.tables || []).map((t, ti) => (
                        <InlineTable key={ti} spec={t} />
                    ))}
                    {(message.askInputs || []).map((ask, ai) => (
                        <InteractiveInputCard key={ai} spec={ask} onSelect={onSelectInput} />
                    ))}

                    {!message.streaming && (message.content || message.failed) && (
                        <div className="mt-3 pt-2.5 border-t border-[var(--border)] flex items-center gap-2">
                            {message.content && (
                                <button
                                    type="button"
                                    onClick={handleCopy}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition"
                                >
                                    {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                                    <span>{copied ? "Copied" : "Copy"}</span>
                                </button>
                            )}
                            {message.failed && message.originalQuery && (
                                <button
                                    type="button"
                                    onClick={() => onRetry(message.originalQuery!)}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md bg-blue-600/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600/20 transition font-medium"
                                >
                                    <RefreshCw size={12} />
                                    <span>Retry</span>
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
