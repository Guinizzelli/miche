import { describe, expect, it } from "vitest";
import { parseFlowConfig } from "../canvas.routes";

describe("parseFlowConfig", () => {
  it("accepts supported Canvas steps and keeps HTML mappings", () => {
    const flow = {
      version: 1,
      steps: [
        { id: "documents_1", type: "documents", config: { document_ids: ["doc-1"] } },
        { id: "prompt_1", type: "prompt", config: { prompt_md: "Analyse", model: "gpt-6.1-sol" } },
        { id: "response_1", type: "response", config: { source_var: "analysis" } },
      ],
      html_template_zone_mapping: {
        zone_1: { role: "analysis", format: "html", instruction: "Angle avocat" },
      },
    };
    expect(parseFlowConfig(flow)).toEqual(flow);
  });

  it.each([
    null,
    [],
    { version: 2, steps: [] },
    { version: 1, steps: [{ id: "same", type: "prompt" }, { id: "same", type: "response" }] },
    { version: 1, steps: [{ id: "prompt", type: "shell" }] },
    { version: 1, steps: [{ id: "bad id", type: "prompt" }] },
  ])("rejects malformed or unsupported Canvas config: %j", (flow) => {
    expect(parseFlowConfig(flow)).toBeNull();
  });

  it("rejects configurations with an excessive number of steps", () => {
    const steps = Array.from({ length: 201 }, (_, index) => ({ id: `note_${index}`, type: "note" }));
    expect(parseFlowConfig({ version: 1, steps })).toBeNull();
  });
});
