import axios from "axios";

export interface ApiError {
    code: string;
    message: string;
    statusCode: number;
}

export function getApiError(error: unknown): ApiError {
    if (axios.isAxiosError(error) && error.response?.data) {
        const rawData = error.response.data as Record<string, unknown>;
        const nested = rawData.error;
        const errorObj = typeof nested === "object" && nested !== null
            ? (nested as Record<string, unknown>)
            : rawData;
        const message =
            (typeof errorObj.message === "string" && errorObj.message) ||
            (typeof rawData.message === "string" && rawData.message) ||
            (typeof nested === "string" && nested) ||
            "Something went wrong";
        return {
            code: (typeof errorObj.code === "string" && errorObj.code) || "UNKNOWN",
            message,
            statusCode: error.response.status ?? 500,
        };
    }
    return { code: "NETWORK_ERROR", message: "Network error", statusCode: 0 };
}
