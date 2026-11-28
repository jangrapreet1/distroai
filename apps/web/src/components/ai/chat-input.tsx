"use client";

import { useRef, useState, useMemo, useEffect } from "react";
import {
    ArrowUp,
    Mic,
    Square,
    ImagePlus,
    X,
    ScanLine,
    Command,
    ChevronRight,
    Slash,
} from "lucide-react";
import { SLASH_COMMANDS } from "./ai-types";

interface ChatInputProps {
    input: string;
    onInputChange: (val: string) => void;
    onSend: (text: string) => void;
    isStreaming: boolean;
    imagePreview: string | null;
    imageBase64: string | null;
    onImageSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onClearImage: () => void;
    onToggleRecording: () => void;
    isRecording: boolean;
    onShowScanner: () => void;
}

export function ChatInput({
    input,
    onInputChange,
    onSend,
    isStreaming,
    imagePreview,
    imageBase64,
    onImageSelect,
    onClearImage,
    onToggleRecording,
    isRecording,
    onShowScanner,
}: ChatInputProps) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const paletteRef = useRef<HTMLDivElement>(null);

    const [showPalette, setShowPalette] = useState(false);
    const [paletteIndex, setPaletteIndex] = useState(0);

    // Auto-resize textarea cleanly
    useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    }, [input]);

    // Close palette on outside click
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (paletteRef.current && !paletteRef.current.contains(e.target as Node)) {
                setShowPalette(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const filteredCommands = useMemo(() => {
        const search = input.startsWith("/") ? input.toLowerCase() : "/";
        const all: { command: string; label: string; description: string; icon: React.ElementType; prompt: string }[] = [];
        for (const cmd of SLASH_COMMANDS) {
            if (cmd.subCommands) {
                for (const sub of cmd.subCommands) {
                    all.push({
                        command: sub.command,
                        label: `${cmd.label} · ${sub.label}`,
                        description: cmd.description,
                        icon: cmd.icon,
                        prompt: sub.prompt,
                    });
                }
            } else {
                all.push(cmd);
            }
        }
        if (search === "/") return all;
        return all.filter(
            (c) =>
                c.command.startsWith(search) ||
                c.label.toLowerCase().includes(search.replace("/", ""))
        );
    }, [input]);

    const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const val = e.target.value;
        onInputChange(val);
        if (val.startsWith("/") && val.length >= 1) {
            setShowPalette(true);
            setPaletteIndex(0);
        } else {
            setShowPalette(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (showPalette && filteredCommands.length > 0) {
            if (e.key === "ArrowDown") {
                e.preventDefault();
                setPaletteIndex((prev) => Math.min(prev + 1, filteredCommands.length - 1));
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setPaletteIndex((prev) => Math.max(prev - 1, 0));
            } else if (e.key === "Enter") {
                e.preventDefault();
                const selected = filteredCommands[paletteIndex];
                setShowPalette(false);
                onInputChange("");
                onSend(selected.prompt);
            } else if (e.key === "Escape") {
                e.preventDefault();
                setShowPalette(false);
            } else if (e.key === "Tab") {
                e.preventDefault();
                const selected = filteredCommands[paletteIndex];
                onInputChange(selected.command + " ");
            }
        } else if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSend(input);
        }
    };

    const toggleSlashPalette = () => {
        if (showPalette) {
            setShowPalette(false);
        } else {
            if (!input.startsWith("/")) {
                onInputChange("/");
            }
            setShowPalette(true);
            setPaletteIndex(0);
            textareaRef.current?.focus();
        }
    };

    const canSend = (Boolean(input.trim()) || Boolean(imageBase64)) && !isStreaming;

    return (
        <div className="px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[var(--bg-primary)] border-t border-[var(--border)]">
            <div className="max-w-3xl mx-auto relative">
                {/* Command Palette Dropdown */}
                {showPalette && filteredCommands.length > 0 && (
                    <div
                        ref={paletteRef}
                        className="absolute left-0 bottom-full mb-2.5 w-full max-w-lg bg-[var(--bg-primary)] border border-[var(--border)] rounded-xl shadow-xl overflow-hidden z-50 animate-in fade-in slide-in-from-bottom-2 duration-150"
                    >
                        <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-secondary)] flex items-center gap-2">
                            <Command size={13} className="text-[var(--text-muted)]" />
                            <span className="text-xs font-medium text-[var(--text-secondary)]">
                                Quick Commands
                            </span>
                            <span className="ml-auto text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                                <span>↑↓ navigate</span>
                                <span aria-hidden="true">·</span>
                                <span>↵ run</span>
                            </span>
                        </div>
                        <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                            {filteredCommands.map((cmd, i) => {
                                const Icon = cmd.icon;
                                const active = i === paletteIndex;
                                return (
                                    <button
                                        key={cmd.command}
                                        type="button"
                                        onClick={() => {
                                            setShowPalette(false);
                                            onInputChange("");
                                            onSend(cmd.prompt);
                                        }}
                                        onMouseEnter={() => setPaletteIndex(i)}
                                        className={`w-full flex items-center gap-3 px-3 py-2 text-left rounded-lg transition-colors ${
                                            active
                                                ? "bg-blue-600/10 text-[var(--text-primary)]"
                                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]"
                                        }`}
                                    >
                                        <div
                                            className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 border ${
                                                active
                                                    ? "border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400"
                                                    : "border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-muted)]"
                                            }`}
                                        >
                                            <Icon size={14} />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 text-xs">
                                                <span className="font-mono font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap shrink-0">
                                                    {cmd.command}
                                                </span>
                                                <span className="text-[var(--text-muted)] truncate">
                                                    {cmd.label}
                                                </span>
                                            </div>
                                            <p className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                                                {cmd.description}
                                            </p>
                                        </div>
                                        <ChevronRight
                                            size={14}
                                            className={`shrink-0 ${
                                                active ? "text-blue-600 dark:text-blue-400" : "text-[var(--text-muted)]/40"
                                            }`}
                                        />
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Unified Elevated Composer Container */}
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] focus-within:border-blue-500/70 focus-within:ring-2 focus-within:ring-blue-500/15 transition-all">
                    {/* Attached Image Preview */}
                    {imagePreview && (
                        <div className="px-3.5 pt-3 flex items-center gap-2">
                            <div className="relative inline-flex items-center gap-2.5 p-1.5 pr-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]">
                                <img
                                    src={imagePreview}
                                    alt="Attached preview"
                                    className="h-10 w-10 rounded-md object-cover border border-[var(--border)]"
                                />
                                <span className="text-xs text-[var(--text-secondary)]">Image attached</span>
                                <button
                                    type="button"
                                    onClick={onClearImage}
                                    aria-label="Remove attached image"
                                    className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--red)] hover:bg-red-500/10 transition"
                                >
                                    <X size={13} />
                                </button>
                            </div>
                        </div>
                    )}

                    <textarea
                        ref={textareaRef}
                        value={input}
                        onChange={handleInputChange}
                        onKeyDown={handleKeyDown}
                        placeholder={
                            imageBase64
                                ? "Ask a question about this image..."
                                : "Ask about stockouts, customer dues, sales trends — or type / for commands"
                        }
                        rows={1}
                        disabled={isStreaming}
                        aria-label="Message DistroAI Copilot"
                        className="w-full px-4 pt-3.5 pb-2 bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none resize-none text-sm leading-relaxed disabled:opacity-50"
                        style={{ maxHeight: 160 }}
                    />

                    {/* Integrated Composer Toolbar */}
                    <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                disabled={isStreaming}
                                aria-label="Upload image"
                                title="Upload invoice or shelf photo"
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                                    imageBase64
                                        ? "bg-blue-600/10 text-blue-600 dark:text-blue-400"
                                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                                }`}
                            >
                                <ImagePlus size={15} />
                                <span className="hidden sm:inline">Image</span>
                            </button>

                            <button
                                type="button"
                                onClick={onShowScanner}
                                disabled={isStreaming}
                                aria-label="Open AR shelf scanner"
                                title="Offline AR shelf scanner"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition"
                            >
                                <ScanLine size={15} />
                                <span className="hidden sm:inline">Scan</span>
                            </button>

                            <button
                                type="button"
                                onClick={toggleSlashPalette}
                                disabled={isStreaming}
                                aria-label="Browse slash commands"
                                title="Quick slash commands"
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                                    showPalette
                                        ? "bg-blue-600/10 text-blue-600 dark:text-blue-400"
                                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                                }`}
                            >
                                <Slash size={14} />
                                <span className="hidden sm:inline">Commands</span>
                            </button>

                            <button
                                type="button"
                                onClick={onToggleRecording}
                                disabled={isStreaming && !isRecording}
                                aria-label={isRecording ? "Stop voice recording" : "Start voice query"}
                                title={isRecording ? "Stop recording" : "Voice query (Hindi / English)"}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                                    isRecording
                                        ? "bg-red-500 text-white"
                                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]"
                                }`}
                            >
                                {isRecording ? <Square size={14} fill="currentColor" /> : <Mic size={15} />}
                                <span className="hidden sm:inline">{isRecording ? "Stop" : "Voice"}</span>
                            </button>
                        </div>

                        <div className="flex items-center gap-3">
                            <span className="hidden md:inline text-[11px] text-[var(--text-muted)]">
                                Enter to send
                            </span>
                            <button
                                type="button"
                                onClick={() => onSend(input)}
                                disabled={!canSend}
                                aria-label="Send message"
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.97] transition disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
                            >
                                <ArrowUp size={16} strokeWidth={2.25} />
                            </button>
                        </div>
                    </div>
                </div>

                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={onImageSelect}
                />
            </div>
        </div>
    );
}
