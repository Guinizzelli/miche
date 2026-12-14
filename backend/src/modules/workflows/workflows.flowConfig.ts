export type CanvasFlowConfig = {
  version: 1;
  steps: Array<Record<string, unknown>>;
  pipelex_mthds?: string;
  [key: string]: unknown;
};

const MAX_FLOW_CONFIG_BYTES = 2 * 1024 * 1024;
const MAX_FLOW_STEPS = 200;

export type FlowConfigValidation =
  | { ok: true; value: CanvasFlowConfig | null }
  | { ok: false; detail: string };

export function validateCanvasFlowConfig(value: unknown): FlowConfigValidation {
  if (value == null) return { ok: true, value: null };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, detail: "flow_config must be an object or null" };
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || !Array.isArray(record.steps)) {
    return {
      ok: false,
      detail: "flow_config must have version 1 and a steps array",
    };
  }
  if (record.steps.length > MAX_FLOW_STEPS) {
    return { ok: false, detail: `flow_config supports at most ${MAX_FLOW_STEPS} steps` };
  }
  if (record.steps.some((step) => !step || typeof step !== "object" || Array.isArray(step))) {
    return { ok: false, detail: "flow_config steps must be objects" };
  }
  if (record.pipelex_mthds !== undefined && typeof record.pipelex_mthds !== "string") {
    return { ok: false, detail: "flow_config.pipelex_mthds must be a string" };
  }
  const size = Buffer.byteLength(JSON.stringify(value), "utf8");
  if (size > MAX_FLOW_CONFIG_BYTES) {
    return { ok: false, detail: "flow_config exceeds the 2 MB limit" };
  }
  return { ok: true, value: value as CanvasFlowConfig };
}
