import { hasApiKeyForModel } from "../../lib/modelSelection";
import { streamChatWithTools, resolveModel } from "../../lib/llm";
import type { UserApiKeys } from "../../lib/llm";

type Step = {
  id: string;
  type: string;
  title?: string;
  next_step_id?: string;
  config?: Record<string, unknown>;
};

const SYSTEM_PROMPT = "You are Mike, an AI legal assistant. Follow the user's instructions using only the supplied document text and inputs. Do not call tools. Respond with plain text or Markdown. If no readable document text is supplied, say so.";

function varName(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value.trim()) ? value.trim() : null;
}

function substitute(template: string, vars: Record<string, string>): string {
  return template.replace(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g, (_match, name: string) => vars[name] ?? "");
}

function nextLinear(steps: Step[], id: string): string | null {
  const index = steps.findIndex((step) => step.id === id);
  return index < 0 ? null : steps.slice(index + 1).find((step) => step.type !== "note")?.id ?? null;
}

function selectedModel(value: unknown, fallback: string): string {
  return resolveModel(typeof value === "string" ? value : null, fallback);
}

async function executePrompt(step: Step, model: string, vars: Record<string, string>, apiKeys: UserApiKeys): Promise<string> {
  const prompt = substitute(typeof step.config?.prompt_md === "string" ? step.config.prompt_md : "", vars);
  let text = "";
  const result = await streamChatWithTools({
    model,
    systemPrompt: SYSTEM_PROMPT,
    messages: [{ role: "user", content: prompt }],
    tools: [],
    apiKeys,
    callbacks: { onContentDelta(delta) { text += delta; } },
  });
  text ||= result.fullText;
  if (!text.trim()) throw new Error(`Le bloc « ${step.title ?? step.id} » n'a renvoyé aucun contenu.`);
  return text;
}

export async function runStandardCanvasFlow(args: {
  steps: Step[];
  inputs: Record<string, string>;
  selectedModel?: string;
  apiKeys: UserApiKeys;
  onProgress?: (event: Record<string, unknown>) => void;
}): Promise<{ finalText: string; outputs: Record<string, string> }> {
  const { steps, inputs, apiKeys, onProgress } = args;
  const defaultModel = resolveModel(args.selectedModel, "gpt-6.1-sol");
  const vars: Record<string, string> = { ...inputs };
  const produced: Record<string, string> = {};
  const byId = new Map(steps.map((step) => [step.id, step]));
  for (const step of steps) {
    if (step.type !== "prompt") continue;
    const requested = typeof step.config?.model === "string" && step.config.model.trim() ? step.config.model : defaultModel;
    const model = selectedModel(requested, "");
    if (!model) throw new Error(`Le bloc « ${step.title ?? step.id} » utilise un modèle non pris en charge : ${requested}.`);
    if (!hasApiKeyForModel(model, apiKeys)) throw new Error(`Ajoute une clé API compatible avec le modèle ${model} dans les réglages.`);
  }

  const branchScoped = new Set<string>();
  const markBranch = (root?: string) => {
    const stack = root ? [root] : [];
    while (stack.length) {
      const id = stack.pop()!;
      if (branchScoped.has(id)) continue;
      const step = byId.get(id);
      if (!step) continue;
      branchScoped.add(id);
      if (step.next_step_id) stack.push(step.next_step_id);
      if (step.type === "condition") stack.push(String(step.config?.if_true_step_id ?? ""), String(step.config?.if_false_step_id ?? ""));
      if (step.type === "switch") {
        for (const item of Array.isArray(step.config?.cases) ? step.config.cases as Array<Record<string, unknown>> : []) stack.push(String(item.step_id ?? ""));
        stack.push(String(step.config?.default_step_id ?? ""));
      }
      if (step.type === "parallel") for (const id of Array.isArray(step.config?.branch_step_ids) ? step.config.branch_step_ids : []) stack.push(String(id));
    }
  };
  for (const step of steps) {
    if (step.type === "condition") { markBranch(String(step.config?.if_true_step_id ?? "")); markBranch(String(step.config?.if_false_step_id ?? "")); }
    if (step.type === "switch") {
      for (const item of Array.isArray(step.config?.cases) ? step.config.cases as Array<Record<string, unknown>> : []) markBranch(String(item.step_id ?? ""));
      markBranch(String(step.config?.default_step_id ?? ""));
    }
    if (step.type === "parallel") for (const id of Array.isArray(step.config?.branch_step_ids) ? step.config.branch_step_ids : []) markBranch(String(id));
  }

  let cursor: string | null = steps[0]?.id ?? null;
  let lastText = "";
  let responseVar: string | null = null;
  const visited = new Set<string>();
  for (let guard = 0; guard < Math.max(1, steps.length * 3) && cursor; guard++) {
    const step = byId.get(cursor);
    if (!step) break;
    if (visited.has(step.id)) throw new Error(`Boucle détectée autour du bloc « ${step.title ?? step.id} ».`);
    visited.add(step.id);

    if (step.type === "prompt") {
      const model = selectedModel(step.config?.model, defaultModel);
      const output = varName(step.config?.output_var) ?? "final";
      lastText = await executePrompt(step, model, vars, apiKeys);
      vars[output] = lastText;
      produced[output] = lastText;
      onProgress?.({ type: "content", text: lastText });
    } else if (step.type === "parallel") {
      const ids = Array.isArray(step.config?.branch_step_ids) ? step.config.branch_step_ids.map(String) : [];
      if (!ids.length) throw new Error(`Le bloc parallèle « ${step.title ?? step.id} » n'a aucune branche.`);
      const branches = ids.map((id) => byId.get(id));
      if (branches.some((branch) => branch?.type !== "prompt")) throw new Error(`Le bloc parallèle « ${step.title ?? step.id} » ne peut contenir que des blocs Prompt.`);
      const results = await Promise.all((branches as Step[]).map(async (branch) => {
        const model = selectedModel(branch.config?.model, defaultModel);
        const text = await executePrompt(branch, model, vars, apiKeys);
        return { branch, text, output: varName(branch.config?.output_var) ?? branch.id };
      }));
      for (const result of results) {
        vars[result.output] = result.text;
        produced[result.output] = result.text;
        lastText = result.text;
        onProgress?.({ type: "content", text: result.text });
      }
    } else if (step.type === "condition") {
      const name = varName(step.config?.var);
      const actual = name ? vars[name] ?? "" : "";
      const target = actual.trim() === String(step.config?.equals ?? "").trim() && String(step.config?.equals ?? "").trim()
        ? step.config?.if_true_step_id : step.config?.if_false_step_id;
      cursor = typeof target === "string" && target.trim() ? target.trim() : nextLinear(steps, step.id);
      continue;
    } else if (step.type === "switch") {
      const name = varName(step.config?.var);
      const actual = name ? vars[name] ?? "" : "";
      const cases = Array.isArray(step.config?.cases) ? step.config.cases as Array<Record<string, unknown>> : [];
      const match = cases.find((item) => String(item.value ?? "").trim() === actual.trim());
      const target = match?.step_id ?? step.config?.default_step_id;
      cursor = typeof target === "string" && target.trim() ? target.trim() : nextLinear(steps, step.id);
      continue;
    } else if (step.type === "response") {
      responseVar = varName(step.config?.source_var) ?? responseVar;
    }

    const explicitNext = typeof step.next_step_id === "string" && step.next_step_id.trim() ? step.next_step_id.trim() : null;
    if (explicitNext) cursor = explicitNext;
    else if (step.type === "parallel") {
      const branchIds = Array.isArray(step.config?.branch_step_ids) ? step.config.branch_step_ids.map(String) : [];
      const branchIndexes = branchIds.map((id) => steps.findIndex((item) => item.id === id)).filter((index) => index >= 0);
      const lastBranchIndex = branchIndexes.length ? Math.max(...branchIndexes) : steps.findIndex((item) => item.id === step.id);
      cursor = steps.slice(lastBranchIndex + 1).find((item) => item.type !== "note")?.id ?? null;
    } else cursor = branchScoped.has(step.id) ? null : nextLinear(steps, step.id);
  }
  if (!lastText) throw new Error("Ce Canvas ne contient aucun bloc Prompt exécutable.");
  const finalText = responseVar && typeof vars[responseVar] === "string" ? vars[responseVar] : lastText;
  return { finalText, outputs: produced };
}
