const HOP_BY_HOP_REQUEST_HEADERS = new Set([
    "host",
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "content-length",
]);

/**
 * Safely constructs an upstream API URL from the configured server-side base URL
 * and incoming catch-all path segments. Blocks protocol/origin escape and traversal.
 */
export function resolveUpstreamUrl(
    baseUrl: string,
    segments: string[],
    search: string
): string | null {
    const trimmed = baseUrl.trim();
    if (!trimmed) return null;

    let base: URL;
    try {
        base = new URL(trimmed);
    } catch {
        return null;
    }

    if (base.protocol !== "http:" && base.protocol !== "https:") {
        return null;
    }

    for (const seg of segments) {
        if (!seg || seg === "." || seg === ".." || seg.includes("/") || seg.includes("\\")) {
            return null;
        }
    }

    const encodedPath = segments.map((s) => encodeURIComponent(s)).join("/");
    const basePath = base.pathname.replace(/\/+$/, "");
    const target = new URL(`${basePath}/api/${encodedPath}`, base.origin);

    if (target.origin !== base.origin) {
        return null;
    }

    if (search) {
        target.search = search.startsWith("?") ? search : `?${search}`;
    }

    return target.toString();
}

/**
 * Strips hop-by-hop HTTP headers before forwarding a request upstream.
 */
export function filterForwardHeaders(incoming: Headers): Headers {
    const out = new Headers();
    incoming.forEach((value, key) => {
        if (!HOP_BY_HOP_REQUEST_HEADERS.has(key.toLowerCase())) {
            out.set(key, value);
        }
    });
    return out;
}
