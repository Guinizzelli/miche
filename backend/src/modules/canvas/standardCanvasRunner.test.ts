import { beforeEach, describe, expect, it, vi } from "vitest";

const llm = vi.hoisted(() => ({ streamChatWithTools: vi.fn() }));

vi.mock("../../lib/llm", () => ({
  streamChatWithTools: llm.streamChatWithTools,
  resolveModel: (model: unknown, fallback: string) => typeof model === "string" && model.startsWith("gpt-") ? model : fallback,
}));
vi.mock("../../lib/modelSelection", () => ({ hasApiKeyForModel: () => true }));

import { runStandardCanvasFlow } from "./standardCanvasRunner";

describe("standard Canvas flow runner", () => {
  beforeEach(() => {
    llm.streamChatWithTools.mockReset();
    llm.streamChatWithTools.mockImplementation(async ({ messages, callbacks }: { messages: Array<{ content: string }>; callbacks?: { onContentDelta?: (text: string) => void } }) => {
      const text = `result:${messages[0]?.content ?? ""}`;
      callbacks?.onContentDelta?.(text);
      return { fullText: text };
    });
  });

  it("substitutes input and prior-step variables and returns the response source", async () => {
    const result = await runStandardCanvasFlow({
      steps: [
        { id: "first", type: "prompt", config: { prompt_md: "Analyse {{documents}}", output_var: "facts" } },
        { id: "last", type: "prompt", config: { prompt_md: "Synthèse {{facts}}", output_var: "draft" } },
        { id: "response", type: "response", config: { source_var: "facts" } },
      ],
      inputs: { documents: "contrat" },
      apiKeys: { openai: "test-key" },
    });
    expect(llm.streamChatWithTools).toHaveBeenCalledTimes(2);
    expect(result.finalText).toBe("result:Analyse contrat");
    expect(result.outputs.draft).toBe("result:Synthèse result:Analyse contrat");
  });

  it("executes only the selected condition branch", async () => {
    const result = await runStandardCanvasFlow({
      steps: [
        { id: "route", type: "condition", config: { var: "choice", equals: "yes", if_true_step_id: "yes", if_false_step_id: "no" } },
        { id: "yes", type: "prompt", config: { prompt_md: "YES", output_var: "answer" } },
        { id: "no", type: "prompt", config: { prompt_md: "NO", output_var: "answer" } },
      ],
      inputs: { choice: "yes" },
      apiKeys: { openai: "test-key" },
    });
    expect(llm.streamChatWithTools).toHaveBeenCalledTimes(1);
    expect(result.finalText).toBe("result:YES");
  });

  it("runs parallel prompt branches concurrently and exposes their outputs", async () => {
    const result = await runStandardCanvasFlow({
      steps: [
        { id: "parallel", type: "parallel", next_step_id: "summary", config: { branch_step_ids: ["a", "b"] } },
        { id: "a", type: "prompt", config: { prompt_md: "A", output_var: "angle_a" } },
        { id: "b", type: "prompt", config: { prompt_md: "B", output_var: "angle_b" } },
        { id: "summary", type: "prompt", config: { prompt_md: "{{angle_a}} + {{angle_b}}", output_var: "final" } },
      ],
      inputs: {},
      apiKeys: { openai: "test-key" },
    });
    expect(llm.streamChatWithTools).toHaveBeenCalledTimes(3);
    expect(result.finalText).toBe("result:result:A + result:B");
  });
});
