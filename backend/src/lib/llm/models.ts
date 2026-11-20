import type { Provider } from "./types";

// ---------------------------------------------------------------------------
// Canonical model IDs
// ---------------------------------------------------------------------------
// Main-chat tier (top-end) — user picks one of these per message.
export const CLAUDE_MAIN_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5"] as const;
export const GEMINI_MAIN_MODELS = ["gemini-3.1-pro-preview", "gemini-3.8-flash"] as const;
export const OPENAI_MAIN_MODELS = ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-luna"] as const;
export const MINIMAX_MAIN_MODELS = ["MiniMax-M3.1-Flash"] as const;
export const DEEPSEEK_MAIN_MODELS = ["deepseek-flash"] as const;

// Mid-tier (used for tabular review) — user picks one in account settings.
export const CLAUDE_MID_MODELS = ["claude-sonnet-5-5"] as const;
export const GEMINI_MID_MODELS = ["gemini-3.8-flash"] as const;
export const OPENAI_MID_MODELS = ["gpt-6.1-terra"] as const;
export const MINIMAX_MID_MODELS = ["MiniMax-M3.1-Flash"] as const;
export const DEEPSEEK_MID_MODELS = ["deepseek-flash"] as const;

// Low-tier (used for title generation, lightweight extractions) — user picks
// one in account settings.
export const CLAUDE_LOW_MODELS = ["claude-haiku-5-5"] as const;
export const GEMINI_LOW_MODELS = ["gemini-3.5-flash-lite"] as const;
export const OPENAI_LOW_MODELS = ["gpt-6-luna"] as const;
export const DEEPSEEK_LOW_MODELS = ["deepseek-flash"] as const;

export const DEFAULT_MAIN_MODEL = "gemini-3.8-flash";
export const DEFAULT_TITLE_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_TABULAR_MODEL = "gemini-3.8-flash";

const CURRENT_MODELS = new Set<string>([
    ...CLAUDE_MAIN_MODELS,
    ...GEMINI_MAIN_MODELS,
    ...OPENAI_MAIN_MODELS,
    ...MINIMAX_MAIN_MODELS,
    ...DEEPSEEK_MAIN_MODELS,
    ...CLAUDE_MID_MODELS,
    ...GEMINI_MID_MODELS,
    ...OPENAI_MID_MODELS,
    ...MINIMAX_MID_MODELS,
    ...DEEPSEEK_MID_MODELS,
    ...CLAUDE_LOW_MODELS,
    ...GEMINI_LOW_MODELS,
    ...OPENAI_LOW_MODELS,
    ...DEEPSEEK_LOW_MODELS,
]);

const LEGACY_MODEL_REPLACEMENTS: Record<string, string> = {
    "claude-opus-4-7": "claude-opus-5-5",
    "claude-sonnet-4-6": "claude-sonnet-5-5",
    "claude-haiku-4-5": "claude-haiku-5-5",
    "gemini-3-flash-preview": "gemini-3.8-flash",
    "gemini-3.1-flash-lite-preview": "gemini-3.5-flash-lite",
    "gpt-5.5": "gpt-6.1-sol",
    "gpt-5.4": "gpt-6.1-terra",
    "gpt-5.4-mini": "gpt-6-luna",
    "gpt-5.4-nano": "gpt-6-luna",
    "MiniMax-M2.7": "MiniMax-M3.1-Flash",
    "deepseek-v4-flash": "deepseek-flash",
};

// ---------------------------------------------------------------------------
// Provider inference
// ---------------------------------------------------------------------------

export function providerForModel(model: string): Provider {
    if (model.startsWith("claude")) return "claude";
    if (model.startsWith("gemini")) return "gemini";
    if (model.startsWith("gpt-")) return "openai";
    if (model.startsWith("MiniMax-")) return "minimax";
    if (model.startsWith("deepseek-")) return "deepseek";
    throw new Error(`Unknown model id: ${model}`);
}

export function resolveModel(id: string | null | undefined, fallback: string): string {
    if (id && CURRENT_MODELS.has(id)) return id;
    if (id && LEGACY_MODEL_REPLACEMENTS[id]) return LEGACY_MODEL_REPLACEMENTS[id];
    return fallback;
}
