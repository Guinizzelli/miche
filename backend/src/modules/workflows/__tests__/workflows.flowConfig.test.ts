import { describe, expect, it } from "vitest";
import { validateCanvasFlowConfig } from "../workflows.flowConfig";

describe("validateCanvasFlowConfig", () => {
  it("accepts a versioned flow with Pipelex source", () => {
    const value = {
      version: 1,
      steps: [{ id: "prompt-1", type: "prompt" }],
      pipelex_mthds: 'domain = "mike_canvas"',
      html_template_zone_mapping: { zone_1: { role: "title", format: "title" } },
    };
    expect(validateCanvasFlowConfig(value)).toEqual({ ok: true, value });
  });

  it("supports clearing a flow config", () => {
    expect(validateCanvasFlowConfig(null)).toEqual({ ok: true, value: null });
    expect(validateCanvasFlowConfig(undefined)).toEqual({ ok: true, value: null });
  });

  it.each([
    ["array", []],
    ["wrong version", { version: 2, steps: [] }],
    ["missing steps", { version: 1 }],
    ["non-object step", { version: 1, steps: ["prompt"] }],
    ["wrong mthds type", { version: 1, steps: [], pipelex_mthds: 3 }],
  ])("rejects %s", (_label, value) => {
    expect(validateCanvasFlowConfig(value).ok).toBe(false);
  });

  it("rejects oversized configs and too many steps", () => {
    expect(validateCanvasFlowConfig({ version: 1, steps: Array.from({ length: 201 }, () => ({})) }).ok).toBe(false);
    expect(validateCanvasFlowConfig({ version: 1, steps: [], blob: "x".repeat(2 * 1024 * 1024) }).ok).toBe(false);
  });
});
