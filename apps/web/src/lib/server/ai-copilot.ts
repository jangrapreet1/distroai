import { GoogleGenAI, ThinkingLevel, type Part } from "@google/genai";
import { type StandaloneStore } from "@/lib/server/standalone-store";
import {
    buildErpContextSnapshot,
    formatGeminiError,
    isPlaceholderGeminiKey,
    isTransientGeminiError,
} from "@/lib/server/ai-copilot-context";

const GEMINI_COPILOT_MODEL = "gemini-4-hydrogen";
const RETRY_DELAYS_MS = [800, 1800];

export { buildErpContextSnapshot, formatGeminiError, isPlaceholderGeminiKey };

export function isGeminiConfigured(): boolean {
    return !isPlaceholderGeminiKey(process.env.GEMINI_API_KEY);
}

function buildSystemInstruction(store: StandaloneStore): string {
    return [
        "You are DistroAI Operations Copilot, an expert B2B FMCG & distribution ERP assistant for Indian wholesalers and distributors.",
        "Always ground every number, retailer name, SKU, order, and invoice strictly in the LIVE ERP SNAPSHOT below. Never invent transactions or figures.",
        "Support English and natural Hinglish smoothly, matching the language the user writes in. Format currency in INR (₹) using Indian number grouping (e.g., ₹1,24,500).",
        "Keep responses crisp, action-oriented, and scannable with markdown headings and bullet points.",
        "When visual comparisons, tabular breakdowns, or step-by-step slash command workflows (/order new, /payment collect, /customer, /order cancel) add clarity, you may emit inline UI blocks using exact syntax:",
        '- Charts: <chart type="bar" title="Chart Title">[{"name":"Label","value":123}]</chart> (type may be bar, line, or pie)',
        '- Tables: <table headers="Col 1,Col 2,Col 3">[["Row1A","Row1B","Row1C"]]</table>',
        '- Interactive Picker Card (use for /order new, /payment collect, /customer when asking the user to pick a retailer or SKU): <ask_input step="Step 1 of 3" title="Select Retailer">["Retailer A","Retailer B","Enter manually"]</ask_input>',
        "Ensure any JSON inside <chart>, <table>, or <ask_input> tags is strictly valid JSON.",
        "",
        "=== LIVE ERP SNAPSHOT ===",
        buildErpContextSnapshot(store),
    ].join("\n");
}

function parseDataUrlImage(dataUrl: string): Part | null {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl.trim());
    if (!match) return null;
    return {
        inlineData: {
            mimeType: match[1],
            data: match[2],
        },
    };
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function* streamGeminiCopilotResponse(
    store: StandaloneStore,
    query: string,
    imageDataUrl?: string,
): AsyncGenerator<string, void, unknown> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || isPlaceholderGeminiKey(apiKey)) {
        throw new Error("API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.");
    }

    const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
            headers: {
                "User-Agent": "aistudio-build",
            },
        },
    });

    const recentTurns = store.aiHistory
        .filter((item) => item.query?.trim() && item.response?.trim())
        .slice(-4)
        .flatMap((item) => [
            { role: "user" as const, parts: [{ text: item.query }] },
            { role: "model" as const, parts: [{ text: item.response }] },
        ]);

    const userParts: Part[] = [];
    if (imageDataUrl) {
        const imgPart = parseDataUrlImage(imageDataUrl);
        if (imgPart) userParts.push(imgPart);
    }
    userParts.push({ text: query });

    const requestParams = {
        model: GEMINI_COPILOT_MODEL,
        contents: [
            ...recentTurns,
            { role: "user" as const, parts: userParts },
        ],
        config: {
            systemInstruction: buildSystemInstruction(store),
            thinkingConfig: {
                thinkingLevel: ThinkingLevel.LOW,
            },
        },
    };

    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
        let yieldedAny = false;
        try {
            const responseStream = await ai.models.generateContentStream(requestParams);
            for await (const chunk of responseStream) {
                const text = chunk.text;
                if (text) {
                    yieldedAny = true;
                    yield text;
                }
            }
            return;
        } catch (err) {
            const canRetry = !yieldedAny && attempt < RETRY_DELAYS_MS.length && isTransientGeminiError(err);
            if (!canRetry) {
                throw err;
            }
            await delay(RETRY_DELAYS_MS[attempt]);
        }
    }
}

