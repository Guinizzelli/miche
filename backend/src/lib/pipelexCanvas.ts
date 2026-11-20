import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

type PipelexFlowConfig = {
  version: 1;
  steps: PipelexFlowStep[];
  pipelex_mthds?: string;
  docx_template_id?: string;
  html_template_document_id?: string;
  html_template_project_id?: string;
  html_template_zone_mapping?: Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;
};

type PipelexFlowStep =
  | { id: string; type: "documents"; title?: string; next_step_id?: string; config?: Record<string, unknown> }
  | { id: string; type: "note"; title?: string; config?: Record<string, unknown> }
  | { id: string; type: "selection"; title?: string; next_step_id?: string; config?: { prompt?: string; choices?: string[]; var?: string } & Record<string, unknown> }
  | { id: string; type: "condition"; title?: string; config?: { var?: string; equals?: string; if_true_step_id?: string; if_false_step_id?: string } & Record<string, unknown> }
  | { id: string; type: "switch"; title?: string; config?: { var?: string; cases?: { value?: string; step_id?: string }[]; default_step_id?: string } & Record<string, unknown> }
  | { id: string; type: "parallel"; title?: string; next_step_id?: string; config?: { branch_step_ids?: string[]; output_var?: string } & Record<string, unknown> }
  | { id: string; type: "prompt"; title?: string; next_step_id?: string; config?: { prompt_md?: string; output_var?: string; model?: string } & Record<string, unknown> }
  | { id: string; type: "response"; title?: string; next_step_id?: string; config?: { source_var?: string } & Record<string, unknown> };

type PipelexRunResult = {
  finalText: string;
  outputDir: string;
  methodPath: string;
  method: string;
};

type PipelexRunProgress = {
  phase: "prepare" | "validate" | "execute" | "read_output";
  status: "start" | "progress" | "done";
  message: string;
  elapsedMs?: number;
  outputFileCount?: number;
  methodPath?: string;
  outputDir?: string;
};

type PipelexMapResult = {
  ok: boolean;
  method: string;
  methodPath: string;
  stdout: string;
  stderr: string;
  error?: string;
};

type ParsedPipe = {
  id: string;
  type?: string;
  description?: string;
  inputs?: string;
  output?: string;
  model?: string;
  prompt?: string;
  expression_template?: string;
  default_outcome?: string;
  steps?: string;
  branches?: string;
  outcomes: Record<string, string>;
};

type PipelexCommandLog = {
  command: string;
  args: string[];
  cwd: string;
  stdout: string;
  stderr: string;
};

const DEFAULT_PROMPT_MODEL_ID = "gpt-6.1-sol";

type PipelexOutputFile = {
  path: string;
  relativePath: string;
  mtimeMs: number;
  size: number;
};

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function sanitizeIdentifier(raw: string, fallback: string): string {
  let value = raw.trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (!value) value = fallback;
  if (/^\d/.test(value)) value = `v_${value}`;
  return value.slice(0, 64);
}

function tomlString(value: string): string {
  return JSON.stringify(value);
}

function multilineToml(value: string): string {
  return `"""\n${value.replaceAll('"""', '\\"\\"\\"')}\n"""`;
}

function parseTomlString(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function pipelexPromptToMike(template: string): string {
  return template
    .replace(/\r\n/g, "\n")
    .replace(/(^|[^\w])@([A-Za-z_][A-Za-z0-9_]*)/g, (_match, prefix: string, name: string) => `${prefix}{{${name}}}`)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseInlineInputs(raw?: string): Record<string, string> {
  if (!raw) return {};
  const body = raw.trim().replace(/^\{/, "").replace(/\}$/, "");
  const inputs: Record<string, string> = {};
  for (const part of body.split(",")) {
    const [key, ...rest] = part.split("=");
    const name = key?.trim();
    const value = rest.join("=").trim();
    if (!name || !value) continue;
    inputs[name] = parseTomlString(value);
  }
  return inputs;
}

function parseSequenceSteps(raw?: string): Array<{ pipe: string; result?: string }> {
  if (!raw) return [];
  const steps: Array<{ pipe: string; result?: string }> = [];
  for (const match of raw.matchAll(/\{([^}]+)\}/g)) {
    const fields: Record<string, string> = {};
    for (const part of match[1].split(",")) {
      const [key, ...rest] = part.split("=");
      const name = key?.trim();
      const value = rest.join("=").trim();
      if (!name || !value) continue;
      fields[name] = parseTomlString(value);
    }
    if (fields.pipe) steps.push({ pipe: fields.pipe, result: fields.result });
  }
  return steps;
}

function parseMthdsBundle(method: string): { mainPipe: string; pipes: Map<string, ParsedPipe> } {
  const pipes = new Map<string, ParsedPipe>();
  let mainPipe = "";
  let section = "";
  const lines = method.replace(/\r\n/g, "\n").split("\n");

  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index];
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const sectionMatch = line.match(/^\[([^\]]+)]$/);
    if (sectionMatch) {
      section = sectionMatch[1];
      const pipeMatch = section.match(/^pipe\.([A-Za-z0-9_]+)$/);
      if (pipeMatch && !pipes.has(pipeMatch[1])) {
        pipes.set(pipeMatch[1], { id: pipeMatch[1], outcomes: {} });
      }
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex < 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (value === '"""') {
      const collected: string[] = [];
      index++;
      while (index < lines.length && lines[index].trim() !== '"""') {
        collected.push(lines[index]);
        index++;
      }
      value = collected.join("\n");
    } else if ((key === "steps" || key === "branches") && value === "[") {
      const collected: string[] = [];
      index++;
      while (index < lines.length && lines[index].trim() !== "]") {
        collected.push(lines[index]);
        index++;
      }
      value = collected.join("\n");
    }

    if (!section && key === "main_pipe") {
      mainPipe = parseTomlString(value);
      continue;
    }

    const pipeMatch = section.match(/^pipe\.([A-Za-z0-9_]+)$/);
    if (pipeMatch) {
      const pipe = pipes.get(pipeMatch[1]) ?? { id: pipeMatch[1], outcomes: {} };
      pipes.set(pipe.id, pipe);
      if (key === "type") pipe.type = parseTomlString(value);
      else if (key === "description") pipe.description = parseTomlString(value);
      else if (key === "inputs") pipe.inputs = value;
      else if (key === "output") pipe.output = parseTomlString(value);
      else if (key === "model") pipe.model = parseTomlString(value);
      else if (key === "prompt") pipe.prompt = value;
      else if (key === "expression_template") pipe.expression_template = parseTomlString(value);
      else if (key === "default_outcome") pipe.default_outcome = parseTomlString(value);
      else if (key === "steps") pipe.steps = value;
      else if (key === "branches") pipe.branches = value;
      continue;
    }

    const outcomeMatch = section.match(/^pipe\.([A-Za-z0-9_]+)\.outcomes$/);
    if (outcomeMatch) {
      const pipe = pipes.get(outcomeMatch[1]) ?? { id: outcomeMatch[1], outcomes: {} };
      pipes.set(pipe.id, pipe);
      pipe.outcomes[parseTomlString(key)] = parseTomlString(value);
    }
  }

  return { mainPipe, pipes };
}

export function parseMthdsToFlowConfig(method: string): PipelexFlowConfig {
  const { mainPipe, pipes } = parseMthdsBundle(method);
  if (!mainPipe || !pipes.has(mainPipe)) throw new Error("Generated MTHDS bundle must define a valid main_pipe.");

  const steps: PipelexFlowStep[] = [];
  const usedIds = new Set<string>();
  const promptOutputVars = new Map<string, string>();

  for (const pipe of pipes.values()) {
    for (const item of parseSequenceSteps(pipe.steps)) {
      if (item.result) promptOutputVars.set(item.pipe, sanitizeIdentifier(item.result, "result"));
    }
    for (const item of parseSequenceSteps(pipe.branches)) {
      if (item.result) promptOutputVars.set(item.pipe, sanitizeIdentifier(item.result, "result"));
    }
  }

  function pushStep(step: PipelexFlowStep) {
    if (usedIds.has(step.id)) return;
    usedIds.add(step.id);
    steps.push(step);
  }

  function pipeInputsMentionConcept(concept: string): boolean {
    for (const pipe of pipes.values()) {
      if (Object.values(parseInlineInputs(pipe.inputs)).includes(concept)) return true;
    }
    return false;
  }

  const usesDocuments =
    pipeInputsMentionConcept("DocumentText") ||
    Array.from(pipes.values()).some((pipe) => pipe.prompt?.includes("@documents") || pipe.prompt?.includes("{{ documents }}"));

  const main = pipes.get(mainPipe);
  const mainSwitch = main?.type === "PipeCondition" ? main : Array.from(pipes.values()).find((pipe) => pipe.type === "PipeCondition");
  const switchVar =
    mainSwitch?.expression_template?.match(/{{\s*([A-Za-z0-9_]+)\s*}}/)?.[1] ??
    Object.entries(parseInlineInputs(mainSwitch?.inputs)).find(([, concept]) => concept === "UserSelection")?.[0] ??
    "analysis";

  function visualTargets(pipeId: string): string[] {
    const pipe = pipes.get(pipeId);
    if (!pipe) return [];
    if (pipe.type === "PipeSequence") return parseSequenceSteps(pipe.steps).flatMap((item) => visualTargets(item.pipe));
    if (pipe.type === "PipeParallel") return [pipe.id];
    if (pipe.type === "PipeLLM") return [pipe.id];
    if (pipe.type === "PipeCondition") return [pipe.id];
    return [];
  }

  function addPromptChain(pipeId: string): string[] {
    const pipe = pipes.get(pipeId);
    if (!pipe) return [];
    if (pipe.type === "PipeSequence") {
      const chain = parseSequenceSteps(pipe.steps).flatMap((item) => addPromptChain(item.pipe));
      for (let index = 0; index < chain.length - 1; index++) {
        const current = steps.find((step) => step.id === chain[index]);
        if (current && current.type === "prompt") current.next_step_id = chain[index + 1];
      }
      return chain;
    }
    if (pipe.type === "PipeParallel") {
      const branchIds = parseSequenceSteps(pipe.branches).flatMap((item) => addPromptChain(item.pipe));
      pushStep({
        id: pipe.id,
        type: "parallel",
        title: pipe.description ?? pipe.id,
        config: {
          branch_step_ids: branchIds,
          output_var: promptOutputVars.get(pipe.id) ?? sanitizeIdentifier(`${pipe.id}_result`, "result"),
        },
      });
      return [pipe.id];
    }
    if (pipe.type !== "PipeLLM") return [];

    const outputVar = promptOutputVars.get(pipe.id) ?? sanitizeIdentifier(pipe.id.replace(/^prompt_?/, "result_"), "result");
    pushStep({
      id: pipe.id,
      type: "prompt",
      title: pipe.description ?? pipe.id,
      config: {
        prompt_md: pipelexPromptToMike(pipe.prompt ?? ""),
        output_var: outputVar,
        model: pipe.model?.trim() || DEFAULT_PROMPT_MODEL_ID,
      },
    });
    return [pipe.id];
  }

  const rootNextId = mainSwitch ? "selection_1" : visualTargets(mainPipe)[0];
  if (usesDocuments) {
    pushStep({
      id: "documents_1",
      type: "documents",
      title: "Documents",
      next_step_id: rootNextId,
      config: { subtitle: "Texte extrait des documents Mike" },
    });
  }

  if (mainSwitch) {
    const outcomeLabels = Object.keys(mainSwitch.outcomes);
    pushStep({
      id: "selection_1",
      type: "selection",
      title: "Type d'analyse",
      next_step_id: mainSwitch.id,
      config: {
        prompt: "Quelle analyse souhaitez-vous produire a partir du document ?",
        choices: outcomeLabels.length ? outcomeLabels : ["Analyse"],
        var: switchVar,
      },
    });
    pushStep({
      id: mainSwitch.id,
      type: "switch",
      title: mainSwitch.description ?? "Routage",
      config: {
        var: switchVar,
        cases: Object.entries(mainSwitch.outcomes).map(([value, target]) => ({
          value,
          step_id: visualTargets(target)[0] ?? target,
        })),
        default_step_id: mainSwitch.default_outcome
          ? visualTargets(mainSwitch.outcomes[mainSwitch.default_outcome] ?? mainSwitch.default_outcome)[0]
          : undefined,
      },
    });
    for (const target of Object.values(mainSwitch.outcomes)) {
      const chain = addPromptChain(target);
      const last = chain.length ? steps.find((step) => step.id === chain[chain.length - 1]) : null;
      if (last?.type === "prompt") {
        const outputVar = last.config?.output_var ?? "result";
        const responseId = `response_${sanitizeIdentifier(outputVar, "result")}`;
        last.next_step_id = responseId;
        pushStep({
          id: responseId,
          type: "response",
          title: last.title ?? "Resultat",
          config: { source_var: outputVar },
        });
      }
    }
  } else {
    const chain = addPromptChain(mainPipe);
    for (let index = 0; index < chain.length - 1; index++) {
      const current = steps.find((step) => step.id === chain[index]);
      if (current?.type === "prompt") current.next_step_id = chain[index + 1];
    }
    const last = chain.length ? steps.find((step) => step.id === chain[chain.length - 1]) : null;
    if (last?.type === "prompt") {
      const outputVar = last.config?.output_var ?? "result";
      last.next_step_id = "response_1";
      pushStep({
        id: "response_1",
        type: "response",
        title: "Resultat",
        config: { source_var: outputVar },
      });
    }
  }

  if (!steps.some((step) => step.type === "prompt")) {
    throw new Error("Generated MTHDS bundle must contain at least one PipeLLM pipe.");
  }
  return { version: 1, steps, pipelex_mthds: method };
}

export function storedPipelexMthds(flow: PipelexFlowConfig): string | null {
  return typeof flow.pipelex_mthds === "string" && flow.pipelex_mthds.trim()
    ? flow.pipelex_mthds.trim()
    : null;
}

export function flowConfigWithStoredMthds(flow: PipelexFlowConfig, title?: string): PipelexFlowConfig {
  const method = compileFlowToMthds(flow, title);
  return { ...flow, pipelex_mthds: method };
}

function referencedTemplateVars(template: string): Set<string> {
  const normalized = template.replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n");
  const vars = new Set<string>();
  for (const match of normalized.matchAll(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g)) {
    vars.add(match[1]);
  }
  return vars;
}

function mikeTemplateToPipelex(template: string): string {
  const normalized = template.replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n");
  return normalized.replace(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g, (_match, name: string) => `\n@${name}\n`);
}

export function compileFlowToMthds(flow: PipelexFlowConfig, title = "Mike Canvas Pipelex Run"): string {
  const steps = flow.steps.filter((step) => step.type !== "note");
  const byId = new Map(steps.map((step) => [step.id, step]));
  const promptSteps = steps.filter((step): step is Extract<PipelexFlowStep, { type: "prompt" }> => step.type === "prompt");
  if (!promptSteps.length) throw new Error("Pipelex mode requires at least one Prompt step.");
  const parallelSteps = steps.filter((step): step is Extract<PipelexFlowStep, { type: "parallel" }> => step.type === "parallel");

  const usesDocuments = steps.some((step) => step.type === "documents");
  const selectionVars = new Map<string, string>();
  for (const step of steps) {
    if (step.type === "selection") {
      const varName = asString(step.config?.var) ?? "selection";
      selectionVars.set(varName, "UserSelection");
    }
  }

  const switchSteps = steps.filter((step): step is Extract<PipelexFlowStep, { type: "switch" }> => step.type === "switch");
  const branchChildIds = new Set<string>();
  for (const step of parallelSteps) {
    for (const branchId of step.config?.branch_step_ids ?? []) {
      if (branchId.trim()) branchChildIds.add(branchId.trim());
    }
  }
  const nextStepIdLinearLocal = (currentId: string): string | null => {
    const index = steps.findIndex((step) => step.id === currentId);
    if (index < 0) return null;
    return steps.slice(index + 1).find((step) => !branchChildIds.has(step.id))?.id ?? null;
  };
  const mainPathSteps = (): Array<Extract<PipelexFlowStep, { type: "parallel" | "prompt" }>> => {
    const result: Array<Extract<PipelexFlowStep, { type: "parallel" | "prompt" }>> = [];
    const visited = new Set<string>();
    let cursor: string | null = steps[0]?.id ?? null;
    for (let guard = 0; guard < steps.length * 3 && cursor; guard++) {
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const step = byId.get(cursor);
      if (!step) break;
      if (step.type === "prompt" || step.type === "parallel") result.push(step);
      if (step.type === "response") break;
      const explicit = "next_step_id" in step ? step.next_step_id?.trim() : "";
      cursor = explicit || nextStepIdLinearLocal(step.id) || null;
    }
    return result;
  };
  const sequenceSteps = parallelSteps.length > 0 ? mainPathSteps() : promptSteps;
  const sequencePipeId = "main_sequence";
  const useMainSequence = switchSteps.length === 0 && sequenceSteps.length > 1;
  const mainStep = switchSteps[0] ?? sequenceSteps[0] ?? promptSteps[0];
  const mainPipe = useMainSequence ? sequencePipeId : sanitizeIdentifier(mainStep.id, "main");
  const knownInputVars = new Set<string>([
    "documents",
    ...Array.from(selectionVars.keys()),
  ]);
  const knownOutputVarsBefore = (targetStepId: string): Set<string> => {
    const result = new Set<string>(knownInputVars);
    for (const step of steps) {
      if (step.id === targetStepId) break;
      if (step.type !== "prompt" && step.type !== "parallel") continue;
      const outputVar = asString(step.config?.output_var);
      if (outputVar) result.add(outputVar);
    }
    return result;
  };
  const inferParallelOutputVar = (parallelStep: Extract<PipelexFlowStep, { type: "parallel" }>): string | null => {
    const explicit = asString(parallelStep.config?.output_var);
    if (explicit) return explicit;
    const parallelIndex = steps.findIndex((step) => step.id === parallelStep.id);
    if (parallelIndex < 0) return null;
    const branchOutputs = new Set<string>();
    for (const branchId of parallelStep.config?.branch_step_ids ?? []) {
      const branch = byId.get(branchId.trim());
      if (branch?.type === "prompt") {
        const outputVar = asString(branch.config?.output_var);
        if (outputVar) branchOutputs.add(outputVar);
      }
    }
    for (const laterStep of steps.slice(parallelIndex + 1)) {
      if (laterStep.type !== "prompt") continue;
      const refs = referencedTemplateVars(asString(laterStep.config?.prompt_md) ?? "");
      const known = knownOutputVarsBefore(laterStep.id);
      for (const ref of refs) {
        if (known.has(ref) || branchOutputs.has(ref)) continue;
        return ref;
      }
    }
    return null;
  };
  const parallelBranchOutputVars = (parallelStep: Extract<PipelexFlowStep, { type: "parallel" }>): string[] => {
    const branchOutputs: string[] = [];
    for (const branchId of parallelStep.config?.branch_step_ids ?? []) {
      const branch = byId.get(branchId.trim());
      if (branch?.type !== "prompt") continue;
      const outputVar = asString(branch.config?.output_var);
      if (outputVar) branchOutputs.push(outputVar);
    }
    return branchOutputs;
  };
  const parallelAggregateAliases = new Map<string, string[]>();
  const expandParallelAggregateRefs = (template: string): string =>
    template.replace(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g, (match, name: string) => {
      const branchOutputs = parallelAggregateAliases.get(name);
      if (!branchOutputs?.length) return match;
      return branchOutputs
        .map((outputVar) => `${outputVar}:\n{{${outputVar}}}`)
        .join("\n\n");
    });
  const lines: string[] = [
    'domain      = "mike_canvas"',
    `description = ${tomlString(title)}`,
    `main_pipe   = ${tomlString(mainPipe)}`,
    "",
    "[concept]",
    'DocumentText  = "Plain text extracted from one or more Mike documents"',
    'UserSelection = "A user selection captured before workflow execution"',
    'CanvasResult  = "The final text result produced by a Canvas prompt"',
    "",
    "[pipe]",
    "",
  ];

  if (useMainSequence) {
    const inputs = [
      ...(usesDocuments ? ['documents = "DocumentText"'] : []),
      ...Array.from(selectionVars.keys()).map((varName) => `${sanitizeIdentifier(varName, "selection")} = "UserSelection"`),
    ];
    lines.push(
      `[pipe.${sequencePipeId}]`,
      'type        = "PipeSequence"',
      `description = ${tomlString("Run the Canvas prompt chain")}`,
      `inputs      = { ${inputs.join(", ")} }`,
      'output      = "CanvasResult"',
      "steps       = [",
    );
    for (const step of sequenceSteps) {
      const pipeId = sanitizeIdentifier(step.id, "prompt");
      const resultName = sanitizeIdentifier(
        step.type === "prompt"
          ? asString(step.config?.output_var) ?? pipeId
          : inferParallelOutputVar(step) ?? `${pipeId}_result`,
        "result",
      );
      lines.push(`  { pipe = ${tomlString(pipeId)}, result = ${tomlString(resultName)} },`);
    }
    lines.push("]", "");
  }

  for (const step of switchSteps) {
    const pipeId = sanitizeIdentifier(step.id, "router");
    const varName = asString(step.config?.var) ?? "selection";
    const safeVar = sanitizeIdentifier(varName, "selection");
    const cases = step.config?.cases ?? [];
    if (!cases.length) throw new Error(`Switch "${step.title ?? step.id}" has no cases.`);

    const inputs = [
      ...(usesDocuments ? ['documents = "DocumentText"'] : []),
      `${safeVar} = "UserSelection"`,
    ];
    lines.push(
      `[pipe.${pipeId}]`,
      'type                = "PipeCondition"',
      `description         = ${tomlString(step.title ?? "Route Canvas execution")}`,
      `inputs              = { ${inputs.join(", ")} }`,
      'output              = "CanvasResult"',
      `expression_template = "{{ ${safeVar} }}"`,
    );
    const defaultTarget = asString(step.config?.default_step_id);
    if (defaultTarget) lines.push(`default_outcome     = ${tomlString(sanitizeIdentifier(defaultTarget, defaultTarget))}`);
    lines.push("", `[pipe.${pipeId}.outcomes]`);
    for (const item of cases) {
      const value = asString(item.value);
      const target = asString(item.step_id);
      if (!value || !target || !byId.has(target)) {
        throw new Error(`Switch "${step.title ?? step.id}" points to an invalid target.`);
      }
      lines.push(`${tomlString(value)} = ${tomlString(sanitizeIdentifier(target, target))}`);
    }
    lines.push("");
  }

  for (const step of parallelSteps) {
    const pipeId = sanitizeIdentifier(step.id, "parallel");
    const parallelOutputVar = inferParallelOutputVar(step);
    const branchIds = (step.config?.branch_step_ids ?? []).map((id) => id.trim()).filter(Boolean);
    if (branchIds.length === 0) throw new Error(`Parallel block "${step.title ?? step.id}" has no branches.`);
    const branchPrompts = branchIds.map((id) => byId.get(id)).filter((item): item is Extract<PipelexFlowStep, { type: "prompt" }> => item?.type === "prompt");
    if (branchPrompts.length !== branchIds.length) {
      throw new Error(`Parallel block "${step.title ?? step.id}" can only point to Prompt blocks for now.`);
    }

    const refs = new Set<string>();
    for (const promptStep of branchPrompts) {
      for (const ref of referencedTemplateVars(asString(promptStep.config?.prompt_md) ?? "")) refs.add(ref);
    }
    const inputs: string[] = [];
    if (usesDocuments && refs.has("documents")) inputs.push('documents = "DocumentText"');
    for (const varName of selectionVars.keys()) {
      if (refs.has(varName)) inputs.push(`${sanitizeIdentifier(varName, "selection")} = "UserSelection"`);
    }
    for (const previousStep of steps) {
      if (previousStep.id === step.id) break;
      if (previousStep.type !== "prompt" && previousStep.type !== "parallel") continue;
      const outputVar = asString(previousStep.config?.output_var);
      if (outputVar && refs.has(outputVar)) {
        inputs.push(`${sanitizeIdentifier(outputVar, "result")} = "CanvasResult"`);
      }
    }

    lines.push(
      `[pipe.${pipeId}]`,
      'type = "PipeParallel"',
      `description = ${tomlString(step.title ?? "Run Canvas branches in parallel")}`,
      `inputs = { ${Array.from(new Set(inputs)).join(", ")} }`,
      'output = "CanvasResult"',
      "add_each_output = true",
      "branches = [",
    );
    for (const branch of branchPrompts) {
      const branchPipeId = sanitizeIdentifier(branch.id, "prompt");
      const resultName = sanitizeIdentifier(asString(branch.config?.output_var) ?? branchPipeId, "result");
      lines.push(`  { pipe = ${tomlString(branchPipeId)}, result = ${tomlString(resultName)} },`);
    }
    lines.push("]", "");
    if (parallelOutputVar) {
      const branchOutputs = parallelBranchOutputVars(step);
      if (branchOutputs.length) parallelAggregateAliases.set(parallelOutputVar, branchOutputs);
      if (!step.config?.output_var) {
        step.config = { ...step.config, output_var: parallelOutputVar };
      }
    }
  }

  for (const step of promptSteps) {
    const pipeId = sanitizeIdentifier(step.id, "prompt");
    const prompt = asString(step.config?.prompt_md);
    if (!prompt) throw new Error(`Prompt "${step.title ?? step.id}" is empty.`);
    const expandedPrompt = expandParallelAggregateRefs(prompt);
    const refs = referencedTemplateVars(expandedPrompt);
    const inputs: string[] = [];
    if (usesDocuments && refs.has("documents")) inputs.push('documents = "DocumentText"');
    for (const varName of selectionVars.keys()) {
      if (refs.has(varName)) inputs.push(`${sanitizeIdentifier(varName, "selection")} = "UserSelection"`);
    }
    for (const previousStep of steps) {
      if (previousStep.id === step.id) break;
      if (previousStep.type !== "prompt" && previousStep.type !== "parallel") continue;
      const outputVar = asString(previousStep.config?.output_var);
      if (outputVar && refs.has(outputVar)) {
        inputs.push(`${sanitizeIdentifier(outputVar, "result")} = "CanvasResult"`);
      }
    }

    lines.push(
      `[pipe.${pipeId}]`,
      'type = "PipeLLM"',
      `description = ${tomlString(step.title ?? "Canvas prompt")}`,
      `inputs = { ${inputs.join(", ")} }`,
      'output = "CanvasResult"',
      `model = ${tomlString(asString(step.config?.model) ?? DEFAULT_PROMPT_MODEL_ID)}`,
      `prompt = ${multilineToml(mikeTemplateToPipelex(expandedPrompt))}`,
      "",
    );
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

function pipelexPocRoot(): string {
  return process.env.PIPELEX_CANVAS_POC_DIR ?? path.resolve(process.cwd(), "..", "..", "pipelex-canvas-poc");
}

function pipelexExe(root: string): string {
  if (process.env.PIPELEX_CLI_PATH?.trim()) return process.env.PIPELEX_CLI_PATH.trim();

  const binName = process.platform === "win32" ? "pipelex.exe" : "pipelex";
  const scriptDir = process.platform === "win32" ? "Scripts" : "bin";
  const localCandidates = [
    path.resolve(process.cwd(), ".venv", scriptDir, binName),
    path.resolve(process.cwd(), "..", ".venv", scriptDir, binName),
    path.resolve(__dirname, "..", "..", "..", ".venv", scriptDir, binName),
  ];
  for (const candidate of localCandidates) {
    if (existsSync(candidate)) return candidate;
  }

  const pocPipelex = path.join(root, ".venv", scriptDir, binName);
  if (existsSync(pocPipelex)) return pocPipelex;

  return path.join(os.homedir(), ".local", "bin", binName);
}

async function runCommand(params: {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  onOutput?: (stream: "stdout" | "stderr", chunk: string) => void;
}): Promise<PipelexCommandLog> {
  return new Promise((resolve, reject) => {
    console.info("[pipelex-canvas] command_start", {
      command: params.command,
      args: params.args,
      cwd: params.cwd,
    });
    const child = spawn(params.command, params.args, {
      cwd: params.cwd,
      env: params.env,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      const text = String(chunk);
      stdout += text;
      params.onOutput?.("stdout", text);
    });
    child.stderr.on("data", (chunk) => {
      const text = String(chunk);
      stderr += text;
      params.onOutput?.("stderr", text);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const log = {
        command: params.command,
        args: params.args,
        cwd: params.cwd,
        stdout,
        stderr,
      };
      if (code === 0) {
        console.info("[pipelex-canvas] command_success", {
          command: params.command,
          args: params.args,
          stdout_tail: stdout.slice(-1000),
          stderr_tail: stderr.slice(-1000),
        });
        resolve(log);
      } else {
        console.error("[pipelex-canvas] command_failed", {
          command: params.command,
          args: params.args,
          code,
          stdout_tail: stdout.slice(-2000),
          stderr_tail: stderr.slice(-2000),
        });
        reject(new Error(`${params.command} ${params.args.join(" ")} failed with code ${code}\n${stderr || stdout}`));
      }
    });
  });
}

async function countFilesDeep(root: string): Promise<number> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      const entryPath = path.join(root, entry.name);
      if (entry.isDirectory()) {
        count += await countFilesDeep(entryPath);
      } else {
        count += 1;
      }
    }
    return count;
  } catch {
    return 0;
  }
}

async function listFilesDeep(root: string, base = root): Promise<PipelexOutputFile[]> {
  const files: PipelexOutputFile[] = [];
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesDeep(entryPath, base)));
      continue;
    }
    const info = await stat(entryPath);
    files.push({
      path: entryPath,
      relativePath: path.relative(base, entryPath).replaceAll(path.sep, "/"),
      mtimeMs: info.mtimeMs,
      size: info.size,
    });
  }
  return files;
}

function extractTextFromPipelexValue(value: unknown): string | null {
  if (typeof value === "string") return value.trim() ? value : null;
  if (!value || typeof value !== "object") return null;

  if (Array.isArray(value)) {
    const parts = value.map((item) => extractTextFromPipelexValue(item)).filter(Boolean);
    return parts.length ? parts.join("\n\n") : null;
  }

  const record = value as Record<string, unknown>;
  const preferredKeys = [
    "markdown",
    "text",
    "content",
    "value",
    "answer",
    "output",
    "final",
    "final_text",
    "main_stuff",
    "json",
  ];
  for (const key of preferredKeys) {
    const extracted = extractTextFromPipelexValue(record[key]);
    if (extracted) return extracted;
  }

  return null;
}

function pipelexOutputScore(file: PipelexOutputFile): number {
  const relativePath = file.relativePath.toLowerCase();
  const name = path.basename(relativePath);
  let score = 0;
  if (name === "main_stuff.md") score += 1000;
  if (name === "main_stuff.json") score += 950;
  if (name === "live_run.json") score += 900;
  if (name === "working_memory.json") score += 700;
  if (relativePath.includes("main_stuff")) score += 300;
  if (relativePath.includes("final") || relativePath.includes("result") || relativePath.includes("output")) score += 120;
  if (name.endsWith(".md")) score += 80;
  if (name.endsWith(".json")) score += 60;
  if (name.endsWith(".txt")) score += 40;
  if (name.endsWith(".html")) score -= 200;
  return score;
}

async function readPipelexFinalText(outputRoot: string): Promise<string> {
  const files = (await listFilesDeep(outputRoot)).filter((file) => /\.(json|md|txt)$/i.test(file.relativePath));
  const candidates = files
    .map((file) => ({ file, score: pipelexOutputScore(file) }))
    .sort((a, b) => b.score - a.score || b.file.mtimeMs - a.file.mtimeMs);

  for (const { file } of candidates) {
    const raw = await readFile(file.path, "utf8");
    if (file.relativePath.toLowerCase().endsWith(".json")) {
      try {
        const parsed = JSON.parse(raw);
        const extracted = extractTextFromPipelexValue(parsed);
        if (extracted) {
          console.info("[pipelex-canvas] output_read", {
            source: file.relativePath,
            bytes: file.size,
          });
          return extracted;
        }
      } catch {
        if (raw.trim()) return raw;
      }
    } else if (raw.trim()) {
      console.info("[pipelex-canvas] output_read", {
        source: file.relativePath,
        bytes: file.size,
      });
      return raw;
    }
  }

  const seenFiles = files.map((file) => file.relativePath).slice(0, 40).join(", ");
  throw new Error(
    `Pipelex run completed but Mike could not find a readable final output in ${outputRoot}. Files: ${seenFiles || "none"}`,
  );
}

export async function runFlowWithPipelex(params: {
  flow: PipelexFlowConfig;
  title?: string;
  inputs: Record<string, string>;
  openaiApiKey: string;
  dryRun?: boolean;
  method?: string;
  onProgress?: (progress: PipelexRunProgress) => void;
}): Promise<PipelexRunResult> {
  const root = pipelexPocRoot();
  const cli = pipelexExe(root);
  const workDir = path.join(os.tmpdir(), `mike-pipelex-${randomUUID()}`);
  const outputDir = path.join(workDir, "results");
  const methodPath = path.join(workDir, "workflow.mthds");
  const inputsPath = path.join(workDir, "inputs.json");

  const method = params.method?.trim() || storedPipelexMthds(params.flow) || compileFlowToMthds(params.flow, params.title);

  await mkdir(outputDir, { recursive: true });
  await writeFile(methodPath, method, "utf8");
  await writeFile(inputsPath, JSON.stringify(params.inputs, null, 2), "utf8");
  params.onProgress?.({
    phase: "prepare",
    status: "done",
    message: "Bundle Pipelex prepare.",
    methodPath,
    outputDir,
  });

  console.info("[pipelex-canvas] run_start", {
    root,
    cli,
    workDir,
    outputDir,
    methodPath,
    input_keys: Object.keys(params.inputs),
    dry_run: params.dryRun === true,
  });

  const env = {
    ...process.env,
    PYTHONUTF8: "1",
    DO_NOT_TRACK: "1",
    OPENAI_API_KEY: params.openaiApiKey,
  };

  try {
    params.onProgress?.({
      phase: "validate",
      status: "start",
      message: "Validation du bundle Pipelex...",
      methodPath,
      outputDir,
    });
    await runCommand({ command: cli, args: ["validate", "bundle", methodPath], cwd: root, env });
    params.onProgress?.({
      phase: "validate",
      status: "done",
      message: "Bundle Pipelex valide.",
      methodPath,
      outputDir,
    });

    const startedAt = Date.now();
    let heartbeatBusy = false;
    const heartbeat = setInterval(() => {
      if (heartbeatBusy) return;
      heartbeatBusy = true;
      void countFilesDeep(outputDir)
        .then((outputFileCount) => {
          params.onProgress?.({
            phase: "execute",
            status: "progress",
            message: "Execution Pipelex en cours...",
            elapsedMs: Date.now() - startedAt,
            outputFileCount,
            methodPath,
            outputDir,
          });
        })
        .finally(() => {
          heartbeatBusy = false;
        });
    }, 5000);

    params.onProgress?.({
      phase: "execute",
      status: "start",
      message: "Execution Pipelex demarree.",
      elapsedMs: 0,
      outputFileCount: 0,
      methodPath,
      outputDir,
    });
    try {
      await runCommand({
        command: cli,
        args: [
          "run",
          "bundle",
          methodPath,
          "--inputs",
          inputsPath,
          ...(params.dryRun ? ["--dry-run"] : []),
          "--output-dir",
          outputDir,
        ],
        cwd: root,
        env,
        onOutput: (_stream, chunk) => {
          const text = chunk.trim();
          if (!text) return;
          console.info("[pipelex-canvas] run_output", {
            text_tail: text.slice(-1000),
          });
        },
      });
    } finally {
      clearInterval(heartbeat);
    }
    params.onProgress?.({
      phase: "execute",
      status: "done",
      message: "Execution Pipelex terminee.",
      elapsedMs: Date.now() - startedAt,
      outputFileCount: await countFilesDeep(outputDir),
      methodPath,
      outputDir,
    });

    params.onProgress?.({
      phase: "read_output",
      status: "start",
      message: "Lecture du resultat final...",
      methodPath,
      outputDir,
    });
    const finalText = await readPipelexFinalText(outputDir);
    params.onProgress?.({
      phase: "read_output",
      status: "done",
      message: "Resultat final charge.",
      methodPath,
      outputDir,
    });
    return {
      finalText,
      outputDir,
      methodPath,
      method,
    };
  } catch (error) {
    const outputFileCount = await countFilesDeep(outputDir);
    console.error("[pipelex-canvas] run_failed", {
      workDir,
      outputDir,
      outputFileCount,
      message: error instanceof Error ? error.message : String(error),
    });
    if (outputFileCount === 0 && !(error instanceof Error && error.message.includes("validate bundle"))) {
      await rm(workDir, { recursive: true, force: true });
    }
    throw error;
  }
}

export async function mapFlowWithPipelex(params: {
  flow: PipelexFlowConfig;
  title?: string;
}): Promise<PipelexMapResult> {
  return validateMthdsBundle({
    method: compileFlowToMthds(params.flow, params.title),
    stepCount: params.flow.steps.length,
  });
}

export async function validateMthdsBundle(params: {
  method: string;
  stepCount?: number;
}): Promise<PipelexMapResult> {
  const root = pipelexPocRoot();
  const cli = pipelexExe(root);
  const workDir = path.join(os.tmpdir(), `mike-pipelex-map-${randomUUID()}`);
  const methodPath = path.join(workDir, "workflow.mthds");

  await mkdir(workDir, { recursive: true });
  await writeFile(methodPath, params.method, "utf8");

  const env = {
    ...process.env,
    PYTHONUTF8: "1",
    DO_NOT_TRACK: "1",
    OPENAI_API_KEY: process.env.OPENAI_API_KEY?.trim() || "dummy-for-validation",
  };

  console.info("[pipelex-canvas] map_start", {
    root,
    cli,
    workDir,
    methodPath,
    step_count: params.stepCount,
  });

  try {
    const validation = await runCommand({
      command: cli,
      args: ["validate", "bundle", methodPath],
      cwd: root,
      env,
    });
    return {
      ok: true,
      method: params.method,
      methodPath,
      stdout: validation.stdout,
      stderr: validation.stderr,
    };
  } catch (error) {
    return {
      ok: false,
      method: params.method,
      methodPath,
      stdout: "",
      stderr: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
