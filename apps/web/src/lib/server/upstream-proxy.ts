import { NextRequest, NextResponse } from "next/server";
import { resolveUpstreamUrl, filterForwardHeaders } from "./upstream-proxy-utils";

export { resolveUpstreamUrl, filterForwardHeaders };

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "content-encoding",
]);

/**
 * Forwards an incoming Next.js API route request to the live NestJS backend
 * when `API_INTERNAL_URL` is configured (e.g. Hetzner Docker Compose stack).
 * Streams SSE responses transparently and fails with 502 rather than silently
 * falling back to the in-memory standalone store.
 */
export async function proxyToUpstream(
    req: NextRequest,
    segments: string[],
    baseUrl: string
): Promise<NextResponse> {
    const targetUrl = resolveUpstreamUrl(baseUrl, segments, req.nextUrl.search);
    if (!targetUrl) {
        return NextResponse.json(
            {
                success: false,
                message: "Invalid upstream API route or configuration.",
                error: { code: "BAD_GATEWAY", message: "Invalid upstream API route or configuration." },
            },
            { status: 400 }
        );
    }

    const method = req.method.toUpperCase();
    const headers = filterForwardHeaders(req.headers);
    const hasBody = method !== "GET" && method !== "HEAD";

    try {
        const upstreamRes = await fetch(targetUrl, {
            method,
            headers,
            body: hasBody ? await req.arrayBuffer() : undefined,
            redirect: "manual",
            cache: "no-store",
        });

        const resHeaders = new Headers();
        upstreamRes.headers.forEach((value, key) => {
            const lower = key.toLowerCase();
            if (lower === "set-cookie") return;
            if (!HOP_BY_HOP_RESPONSE_HEADERS.has(lower)) {
                resHeaders.set(key, value);
            }
        });

        const getSetCookie = (
            upstreamRes.headers as Headers & { getSetCookie?: () => string[] }
        ).getSetCookie;
        if (typeof getSetCookie === "function") {
            for (const cookie of getSetCookie.call(upstreamRes.headers)) {
                resHeaders.append("set-cookie", cookie);
            }
        } else {
            const rawCookie = upstreamRes.headers.get("set-cookie");
            if (rawCookie) resHeaders.append("set-cookie", rawCookie);
        }

        return new NextResponse(upstreamRes.body, {
            status: upstreamRes.status,
            headers: resHeaders,
        });
    } catch {
        return NextResponse.json(
            {
                success: false,
                message: "Upstream API service is temporarily unavailable.",
                error: {
                    code: "BAD_GATEWAY",
                    message: "Upstream API service is temporarily unavailable.",
                },
            },
            { status: 502 }
        );
    }
}
