import axios from "axios";
import { useAuthStore } from "@/stores/auth.store";
import { useUpgradeStore } from "@/stores/upgrade.store";
import { getApiBaseUrl } from "./api-url";

const apiClient = axios.create({
    baseURL: getApiBaseUrl(),
    headers: { "Content-Type": "application/json" },
});

// Request: attach access token
apiClient.interceptors.request.use((config) => {
    const token = useAuthStore.getState().accessToken;
    if (token) {
        config.headers.Authorization = `Bearer ${token}`;
    }
    // For FormData requests (e.g. file uploads), remove default Content-Type so browser sets multipart boundary
    if (typeof FormData !== "undefined" && config.data instanceof FormData) {
        const headers = config.headers as
            | { delete?: (name: string) => void }
            | Record<string, unknown>
            | undefined;
        if (headers && typeof (headers as { delete?: (name: string) => void }).delete === "function") {
            (headers as { delete: (name: string) => void }).delete("Content-Type");
            (headers as { delete: (name: string) => void }).delete("content-type");
        } else if (headers) {
            delete (headers as Record<string, unknown>)["Content-Type"];
            delete (headers as Record<string, unknown>)["content-type"];
        }
    }
    return config;
});

// Response: unwrap { success, data } wrapper + handle 401 refresh
let isRefreshing = false;
let failedQueue: {
    resolve: (t: string) => void;
    reject: (e: unknown) => void;
}[] = [];

function processQueue(error: unknown, token: string | null) {
    failedQueue.forEach((p) =>
        error ? p.reject(error) : p.resolve(token as string)
    );
    failedQueue = [];
}

apiClient.interceptors.response.use(
    (response) => {
        // Unwrap { success: true, data: ... }
        if (response.data?.success && response.data?.data !== undefined) {
            response.data = response.data.data;
        }
        return response;
    },
    async (error) => {
        const originalRequest = error.config;
        const errorCode = error.response?.data?.code;

        // Catch explicitly defined plan limits — but ONLY on user-initiated mutations (POST/PUT/PATCH/DELETE),
        // never on background GET fetches (React Query) which would cause the modal to pop on page load.
        const isGetRequest = originalRequest?.method?.toLowerCase() === 'get';
        if (
            (errorCode === 'PLAN_LIMIT_REACHED' || error.response?.status === 402)
            && !originalRequest.headers?.['x-suppress-upgrade-modal']
            && !isGetRequest
        ) {
            const featureName = error.response?.data?.feature?.replace(/([A-Z])/g, " $1").toLowerCase()
                || error.response?.data?.message
                || "this feature";

            useUpgradeStore.getState().openModal(featureName);
            return Promise.reject(error);
        }

        const requestUrl = String(originalRequest?.url || "");
        const isAuthEndpoint =
            requestUrl.includes("/auth/login") ||
            requestUrl.includes("/auth/register") ||
            requestUrl.includes("/auth/refresh");

        if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    failedQueue.push({ resolve, reject });
                }).then((token) => {
                    originalRequest.headers.Authorization = `Bearer ${token}`;
                    return apiClient(originalRequest);
                });
            }

            originalRequest._retry = true;
            isRefreshing = true;

            const { refreshToken, setTokens, logout } = useAuthStore.getState();

            if (!refreshToken) {
                logout();
                if (typeof window !== "undefined") window.location.href = "/login";
                return Promise.reject(error);
            }

            try {
                const res = await axios.post(
                    `${getApiBaseUrl()}/api/v1/auth/refresh`,
                    { refreshToken }
                );
                const { accessToken: newAccess, refreshToken: newRefresh } =
                    res.data?.data ?? res.data;
                setTokens({ accessToken: newAccess, refreshToken: newRefresh });

                // Set cookie for middleware
                const isHttps = typeof window !== "undefined" && window.location.protocol === "https:";
                const attrs = isHttps ? "path=/;max-age=2592000;SameSite=None;Secure;Partitioned" : "path=/;max-age=2592000;SameSite=Lax";
                document.cookie = `accessToken=${newAccess};${attrs}`;

                processQueue(null, newAccess);
                originalRequest.headers.Authorization = `Bearer ${newAccess}`;
                return apiClient(originalRequest);
            } catch (refreshError: unknown) {
                processQueue(refreshError, null);
                // Only perform hard logout if backend explicitly rejected with 401/403 (invalid or revoked token).
                // Do NOT log out on temporary network issues, 429 rate limits, or server restarts.
                const status = axios.isAxiosError(refreshError) ? refreshError.response?.status : undefined;
                const isUnauthorized = status === 401 || status === 403;
                if (isUnauthorized) {
                    logout();
                    document.cookie =
                        "accessToken=;path=/;expires=Thu, 01 Jan 1970 00:00:00 GMT";
                    if (typeof window !== "undefined") window.location.href = "/login";
                }
                return Promise.reject(refreshError);
            } finally {
                isRefreshing = false;
            }
        }

        return Promise.reject(error);
    }
);

export default apiClient;

export * from "./api-errors";
