"use client";

import { useId } from "react";

export function Logo({ className = "w-8 h-8", textCls = "text-xl", showText = true }: { className?: string, textCls?: string, showText?: boolean }) {
    const gradientId = useId();
    const isLarge = className.includes("w-10") || className.includes("w-12");
    const size = isLarge ? 40 : 32;

    return (
        <div className="flex items-center gap-2.5">
            <svg
                viewBox="0 0 40 40"
                width={size}
                height={size}
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className={`${className} shrink-0`}
                style={{ width: `${size}px`, height: `${size}px`, maxWidth: `${size}px`, maxHeight: `${size}px` }}
            >
                <path d="M20 3.5L35 12V28L20 36.5L5 28V12L20 3.5Z" fill={`url(#${gradientId})`} fillOpacity="0.15" stroke={`url(#${gradientId})`} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M20 19.5L35 12" stroke={`url(#${gradientId})`} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M5 12L20 19.5V36.5" stroke={`url(#${gradientId})`} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />

                <path d="M20 8.5L22 14.5L28 16.5L22 18.5L20 24.5L18 18.5L12 16.5L18 14.5L20 8.5Z" fill={`url(#${gradientId})`} />

                <defs>
                    <linearGradient id={gradientId} x1="5" y1="3.5" x2="35" y2="36.5" gradientUnits="userSpaceOnUse">
                        <stop stopColor="#3b82f6" />
                        <stop offset="1" stopColor="#6366f1" />
                    </linearGradient>
                </defs>
            </svg>
            {showText && (
                <span className={`font-bold tracking-tight text-[var(--text-primary)] font-sans ${textCls}`}>
                    DistroAI
                </span>
            )}
        </div>
    );
}
