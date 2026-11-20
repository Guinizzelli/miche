import { MODELS, type ModelOption } from "../components/assistant/ModelToggle";
import type { ApiKeyState } from "@/app/lib/mikeApi";

export type ModelProvider =
    | "claude"
    | "gemini"
    | "openai"
    | "minimax"
    | "deepseek";

export function getModelProvider(modelId: string): ModelProvider | null {
    const model = MODELS.find((m) => m.id === modelId);
    if (!model) {
        if (modelId.startsWith("claude-")) return "claude";
        if (modelId.startsWith("gemini-")) return "gemini";
        if (modelId.startsWith("gpt-")) return "openai";
        if (modelId.startsWith("MiniMax-")) return "minimax";
        if (modelId.startsWith("deepseek-")) return "deepseek";
        return null;
    }
    return modelGroupToProvider(model.group);
}

export function isModelAvailable(
    modelId: string,
    apiKeys: ApiKeyState,
): boolean {
    const provider = getModelProvider(modelId);
    if (!provider) return false;
    return isProviderAvailable(provider, apiKeys);
}

export function isProviderAvailable(
    provider: ModelProvider,
    apiKeys: ApiKeyState,
): boolean {
    return !!apiKeys[provider]?.configured;
}

export function providerLabel(provider: ModelProvider): string {
    if (provider === "claude") return "Anthropic (Claude)";
    if (provider === "openai") return "OpenAI";
    if (provider === "minimax") return "MiniMax";
    if (provider === "deepseek") return "DeepSeek";
    return "Google (Gemini)";
}

export function modelGroupToProvider(
    group: ModelOption["group"],
): ModelProvider {
    if (group === "Anthropic") return "claude";
    if (group === "OpenAI") return "openai";
    if (group === "MiniMax") return "minimax";
    if (group === "DeepSeek") return "deepseek";
    return "gemini";
}
