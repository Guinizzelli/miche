import type {
    LlmMessage,
    NormalizedToolCall,
    NormalizedToolResult,
    OpenAIToolSchema,
    Provider,
    StreamChatParams,
    StreamChatResult,
    UserApiKeys,
} from "./types";

const MAX_OUTPUT_TOKENS = 16384;

type ChatRole = "system" | "user" | "assistant" | "tool";

type ChatMessage = {
    role: ChatRole;
    content?: string | null;
    tool_call_id?: string;
    tool_calls?: ChatToolCall[];
};

type ChatToolCall = {
    id: string;
    type: "function";
    function: {
        name: string;
        arguments: string;
    };
};

type ChatCompletionChunk = {
    choices?: Array<{
        delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            tool_calls?: Array<{
                index?: number;
                id?: string;
                type?: "function";
                function?: {
                    name?: string;
                    arguments?: string;
                };
            }>;
        };
    }>;
};

type ChatCompletionResponse = {
    choices?: Array<{
        message?: {
            content?: string | null;
            reasoning_content?: string | null;
        };
    }>;
};

const PROVIDER_CONFIG: Record<
    Extract<Provider, "minimax" | "deepseek">,
    { url: string; env: string }
> = {
    minimax: {
        url: "https://api.minimax.io/v1/chat/completions",
        env: "MINIMAX_API_KEY",
    },
    deepseek: {
        url: "https://api.deepseek.com/chat/completions",
        env: "DEEPSEEK_API_KEY",
    },
};

function apiKey(
    provider: Extract<Provider, "minimax" | "deepseek">,
    apiKeys?: UserApiKeys,
): string {
    const override = provider === "minimax" ? apiKeys?.minimax : apiKeys?.deepseek;
    return override?.trim() || process.env[PROVIDER_CONFIG[provider].env]?.trim() || "";
}

function toMessages(systemPrompt: string, messages: LlmMessage[]): ChatMessage[] {
    return [
        { role: "system", content: systemPrompt },
        ...messages.map((message) => ({
            role: message.role,
            content: message.content,
        })),
    ];
}

function extractSseJson(buffer: string): { events: unknown[]; rest: string } {
    const events: unknown[] = [];
    const chunks = buffer.split(/\n\n/);
    const rest = chunks.pop() ?? "";

    for (const chunk of chunks) {
        const dataLines = chunk
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim());

        for (const data of dataLines) {
            if (!data || data === "[DONE]") continue;
            try {
                events.push(JSON.parse(data));
            } catch {
                // Keep malformed partial events buffered until the next read.
            }
        }
    }

    return { events, rest };
}

function parseToolCall(call: ChatToolCall): NormalizedToolCall {
    let input: Record<string, unknown> = {};
    try {
        const parsed = JSON.parse(call.function.arguments || "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            input = parsed as Record<string, unknown>;
        }
    } catch {
        input = {};
    }

    return {
        id: call.id,
        name: call.function.name,
        input,
    };
}

function stripThinkBlocks(text: string): string {
    return text.replace(/<think>[\s\S]*?<\/think>\s*/g, "");
}

function createThinkBlockRouter(callbacks: StreamChatParams["callbacks"]) {
    let buffer = "";
    let inThink = false;
    let visibleText = "";
    let sawReasoning = false;

    const emitVisible = (text: string) => {
        if (!text) return;
        visibleText += text;
        callbacks?.onContentDelta?.(text);
    };

    const emitReasoning = (text: string) => {
        if (!text) return;
        sawReasoning = true;
        callbacks?.onReasoningDelta?.(text);
    };

    const consume = (chunk: string) => {
        buffer += chunk;
        while (buffer) {
            if (inThink) {
                const end = buffer.indexOf("</think>");
                if (end === -1) {
                    emitReasoning(buffer);
                    buffer = "";
                    return;
                }
                emitReasoning(buffer.slice(0, end));
                buffer = buffer.slice(end + "</think>".length);
                inThink = false;
                continue;
            }

            const start = buffer.indexOf("<think>");
            if (start === -1) {
                const keep = Math.min(buffer.length, "<think>".length - 1);
                const emitLength = buffer.length - keep;
                if (emitLength > 0) {
                    emitVisible(buffer.slice(0, emitLength));
                    buffer = buffer.slice(emitLength);
                }
                return;
            }

            emitVisible(buffer.slice(0, start));
            buffer = buffer.slice(start + "<think>".length);
            inThink = true;
        }
    };

    const flush = () => {
        if (inThink) emitReasoning(buffer);
        else emitVisible(buffer);
        buffer = "";
        if (sawReasoning) callbacks?.onReasoningBlockEnd?.();
        return visibleText;
    };

    return { consume, flush };
}

async function postChat(params: {
    provider: Extract<Provider, "minimax" | "deepseek">;
    model: string;
    messages: ChatMessage[];
    tools?: OpenAIToolSchema[];
    stream?: boolean;
    maxTokens?: number;
    apiKeys?: UserApiKeys;
}): Promise<Response> {
    const response = await fetch(PROVIDER_CONFIG[params.provider].url, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${apiKey(params.provider, params.apiKeys)}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: params.model,
            messages: params.messages,
            tools: params.tools?.length ? params.tools : undefined,
            stream: params.stream,
            max_tokens: params.maxTokens ?? MAX_OUTPUT_TOKENS,
        }),
    });

    if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
            `${params.provider} request failed (${response.status}): ${text || response.statusText}`,
        );
    }

    return response;
}

export async function streamOpenCompatible(
    provider: Extract<Provider, "minimax" | "deepseek">,
    params: StreamChatParams,
): Promise<StreamChatResult> {
    const { callbacks = {}, runTools, tools = [] } = params;
    const maxIter = params.maxIterations ?? 10;
    const messages = toMessages(params.systemPrompt, params.messages);
    let fullText = "";

    for (let iter = 0; iter < maxIter; iter++) {
        const response = await postChat({
            provider,
            model: params.model,
            messages,
            tools,
            stream: true,
            apiKeys: params.apiKeys,
        });
        if (!response.body) throw new Error(`${provider} response had no body`);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const toolCallDrafts = new Map<number, ChatToolCall>();
        let buffer = "";
        let text = "";
        let sawReasoning = false;
        const thinkRouter = createThinkBlockRouter(callbacks);

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const extracted = extractSseJson(buffer);
            buffer = extracted.rest;

            for (const event of extracted.events as ChatCompletionChunk[]) {
                const delta = event.choices?.[0]?.delta;
                if (!delta) continue;

                if (delta.reasoning_content) {
                    sawReasoning = true;
                    callbacks.onReasoningDelta?.(delta.reasoning_content);
                }

                if (delta.content) {
                    text += delta.content;
                    thinkRouter.consume(delta.content);
                }

                for (const deltaCall of delta.tool_calls ?? []) {
                    const index = deltaCall.index ?? toolCallDrafts.size;
                    const current =
                        toolCallDrafts.get(index) ??
                        ({
                            id: deltaCall.id ?? `tool-${index}`,
                            type: "function",
                            function: { name: "", arguments: "" },
                        } satisfies ChatToolCall);
                    if (deltaCall.id) current.id = deltaCall.id;
                    if (deltaCall.function?.name) {
                        current.function.name += deltaCall.function.name;
                    }
                    if (deltaCall.function?.arguments) {
                        current.function.arguments += deltaCall.function.arguments;
                    }
                    toolCallDrafts.set(index, current);
                }
            }
        }

        const visibleText = thinkRouter.flush();
        if (sawReasoning) callbacks.onReasoningBlockEnd?.();

        const toolCalls = Array.from(toolCallDrafts.values()).filter(
            (call) => call.function.name,
        );
        const normalized = toolCalls.map(parseToolCall);
        fullText += visibleText;

        if (!normalized.length || !runTools) {
            if (!visibleText && text) fullText += stripThinkBlocks(text);
            break;
        }

        for (const call of normalized) callbacks.onToolCallStart?.(call);
        messages.push({
            role: "assistant",
            content: text || null,
            tool_calls: toolCalls,
        });

        const results = await runTools(normalized);
        for (const result of results) {
            messages.push({
                role: "tool",
                tool_call_id: result.tool_use_id,
                content: result.content,
            });
        }
    }

    return { fullText };
}

export async function completeOpenCompatibleText(
    provider: Extract<Provider, "minimax" | "deepseek">,
    params: {
        model: string;
        systemPrompt?: string;
        user: string;
        maxTokens?: number;
        apiKeys?: UserApiKeys;
    },
): Promise<string> {
    const response = await postChat({
        provider,
        model: params.model,
        messages: toMessages(params.systemPrompt ?? "", [
            { role: "user", content: params.user },
        ]),
        maxTokens: params.maxTokens ?? 512,
        apiKeys: params.apiKeys,
    });
    const json = (await response.json()) as ChatCompletionResponse;
    const message = json.choices?.[0]?.message;
    const content = message?.content ?? "";
    return stripThinkBlocks(content);
}

export type { NormalizedToolResult };
