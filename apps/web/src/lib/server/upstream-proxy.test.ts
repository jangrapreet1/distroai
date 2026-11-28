import { resolveUpstreamUrl, filterForwardHeaders } from "./upstream-proxy-utils";

describe("upstream-proxy", () => {
    describe("resolveUpstreamUrl", () => {
        it("builds a valid upstream URL with encoded segments and query string", () => {
            expect(
                resolveUpstreamUrl("http://api:3000", ["v1", "orders", "ord 1"], "?status=CONFIRMED")
            ).toBe("http://api:3000/api/v1/orders/ord%201?status=CONFIRMED");
        });

        it("supports https base URLs with a trailing slash", () => {
            expect(resolveUpstreamUrl("https://api.distroai.com/", ["v1", "health"], "")).toBe(
                "https://api.distroai.com/api/v1/health"
            );
        });

        it("rejects path traversal and slash injection segments", () => {
            expect(resolveUpstreamUrl("http://api:3000", ["v1", "..", "admin"], "")).toBeNull();
            expect(resolveUpstreamUrl("http://api:3000", ["v1", "a/b"], "")).toBeNull();
            expect(resolveUpstreamUrl("http://api:3000", ["v1", "."], "")).toBeNull();
        });

        it("rejects non-http(s) protocols and invalid URLs", () => {
            expect(resolveUpstreamUrl("file:///etc/passwd", ["v1", "health"], "")).toBeNull();
            expect(resolveUpstreamUrl("javascript:alert(1)", ["v1", "health"], "")).toBeNull();
            expect(resolveUpstreamUrl("not-a-url", ["v1", "health"], "")).toBeNull();
        });
    });

    describe("filterForwardHeaders", () => {
        it("strips hop-by-hop headers while preserving auth and content-type", () => {
            const incoming = new Headers({
                host: "example.com",
                connection: "keep-alive",
                "content-length": "123",
                authorization: "Bearer tok-123",
                "content-type": "application/json",
                "x-custom": "ok",
            });
            const filtered = filterForwardHeaders(incoming);
            expect(filtered.get("host")).toBeNull();
            expect(filtered.get("connection")).toBeNull();
            expect(filtered.get("content-length")).toBeNull();
            expect(filtered.get("authorization")).toBe("Bearer tok-123");
            expect(filtered.get("content-type")).toBe("application/json");
            expect(filtered.get("x-custom")).toBe("ok");
        });
    });
});
