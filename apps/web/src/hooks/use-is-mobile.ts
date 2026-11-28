"use client";

import { useSyncExternalStore } from "react";

export function useIsMobile(breakpoint: number = 768): boolean {
    const query = `(max-width: ${breakpoint - 1}px)`;

    return useSyncExternalStore(
        (onStoreChange) => {
            if (typeof window === "undefined") return () => {};
            const mediaQuery = window.matchMedia(query);
            mediaQuery.addEventListener?.("change", onStoreChange);
            return () => mediaQuery.removeEventListener?.("change", onStoreChange);
        },
        () => (typeof window !== "undefined" ? window.matchMedia(query).matches : false),
        () => false,
    );
}
