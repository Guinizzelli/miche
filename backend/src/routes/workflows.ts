import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { requireAuth } from "../middleware/auth";
import { createServerSupabase } from "../lib/supabase";
import { flowConfigWithStoredMthds, mapFlowWithPipelex, parseMthdsToFlowConfig, validateMthdsBundle } from "../lib/pipelexCanvas";
import { completeText, providerForModel, resolveModel } from "../lib/llm";
import { getUserApiKeys } from "../lib/userSettings";
import { loadDocxAnalysisTemplate, templateInstructionForPipelex } from "../lib/docxAnalysisTemplates";
import {
  loadHtmlTemplateDocument,
  renderHtmlTemplateForProject,
  type HtmlTemplateZone,
  type HtmlTemplateVariables,
} from "../lib/htmlTemplates";
import { htmlToPdfBuffer, htmlToPngBuffer } from "../lib/htmlPdf";

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

export const workflowsRouter = Router();

type Db = ReturnType<typeof createServerSupabase>;

type WorkflowRecord = {
  id: string;
  user_id: string | null;
  is_system: boolean;
  [key: string]: unknown;
};

const PIPELEX_GENERATE_DEFAULT_MODEL = "gpt-6.1-sol";
const PIPELEX_MODEL_AUDIT_DEFAULT_MODEL = "gpt-6-luna";
const PIPELEX_MODEL_OPTIONS = ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-luna"] as const;

const CANVAS_TOOL_REGISTRY = {
  documents: {
    label: "Documents du projet",
    executable: true,
    instruction: "Use DocumentText/@documents for selected Mike project documents.",
  },
  docx: {
    label: "Generation DOCX",
    executable: true,
    instruction: "The final output may be structured as a DOCX-ready note, but do not emit a tool pipe for DOCX rendering.",
  },
  render_html_template: {
    label: "Template HTML",
    executable: true,
    instruction: "Use when the final workflow output must be rendered into a selected HTML template. The final PipeLLM must return strict JSON for the template variables.",
  },
  project_search: {
    label: "Recherche interne projet",
    executable: false,
    instruction: "Planned tool only. Do not emit a PipeFunc/PipeSearch for it yet; you may leave a clear placeholder in descriptions/prompts.",
  },
  web_search: {
    label: "Recherche web",
    executable: false,
    instruction: "Planned tool only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
  legifrance: {
    label: "Legifrance",
    executable: false,
    instruction: "Planned legal-source tool only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
  jurisprudence: {
    label: "Jurisprudence",
    executable: false,
    instruction: "Planned case-law tool only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
  mcp_external: {
    label: "MCP externe",
    executable: false,
    instruction: "Planned external connector only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
} as const;

type CanvasToolId = keyof typeof CANVAS_TOOL_REGISTRY;

function normalizeAllowedCanvasTools(raw: unknown): CanvasToolId[] {
  const values = Array.isArray(raw) ? raw : ["documents", "docx"];
  const allowed = new Set(Object.keys(CANVAS_TOOL_REGISTRY));
  const normalized = values
    .filter((value): value is string => typeof value === "string")
    .filter((value): value is CanvasToolId => allowed.has(value));
  return normalized.length ? Array.from(new Set(normalized)) : ["documents", "docx"];
}

function canvasToolPromptSection(toolIds: CanvasToolId[]): string {
  const selected = toolIds.map((id) => {
    const tool = CANVAS_TOOL_REGISTRY[id];
    return `- ${id} (${tool.label}) — ${tool.executable ? "executable now" : "planned only"}: ${tool.instruction}`;
  });
  const notSelected = Object.keys(CANVAS_TOOL_REGISTRY)
    .filter((id) => !toolIds.includes(id as CanvasToolId))
    .map((id) => `- ${id}`);
  return `Allowed Mike tools for this Canvas:
${selected.join("\n")}

Rules for tools:
- Do not invent tools that are not in the allowed list.
- For planned-only tools, do not emit executable PipeFunc/PipeSearch/tool pipes yet because the Mike runtime cannot execute them.
- If a planned-only tool is requested by the user, represent it as a future placeholder in descriptions/prompts, or explain through the workflow structure that it requires a later tool block.
- Tools not selected are forbidden: ${notSelected.join(", ") || "none"}.`;
}

function extractMthdsBundle(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:mthds|toml)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  if (!candidate.includes("main_pipe") || !candidate.includes("[pipe")) {
    throw new Error("The model did not return a valid MTHDS bundle.");
  }
  return normalizePipelexInlineSigils(candidate);
}

function collectPipelexVariableNames(method: string): Set<string> {
  const names = new Set<string>();
  for (const match of method.matchAll(/inputs\s*=\s*\{([^}]*)}/g)) {
    for (const name of match[1].matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*=/g)) {
      names.add(name[1]);
    }
  }
  for (const match of method.matchAll(/result\s*=\s*"([A-Za-z_][A-Za-z0-9_]*)"/g)) {
    names.add(match[1]);
  }
  return names;
}

function normalizePipelexInlineSigils(method: string): string {
  const names = Array.from(collectPipelexVariableNames(method)).sort((a, b) => b.length - a.length);
  if (!names.length) return method;
  const refPattern = new RegExp(`@(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![A-Za-z0-9_])`, "g");
  return method
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      return line.replace(refPattern, (match) => {
        if (trimmed === match) return match;
        return `\n${match}\n`;
      });
    })
    .join("\n");
}

function hasApiKeyForModel(model: string, apiKeys: Awaited<ReturnType<typeof getUserApiKeys>>): boolean {
  const provider = providerForModel(model);
  if (provider === "claude") return !!apiKeys.claude?.trim();
  if (provider === "gemini") return !!apiKeys.gemini?.trim();
  if (provider === "openai") return !!apiKeys.openai?.trim();
  if (provider === "minimax") return !!apiKeys.minimax?.trim();
  return !!apiKeys.deepseek?.trim();
}

function providerNameForModel(model: string): string {
  const provider = providerForModel(model);
  if (provider === "claude") return "Anthropic";
  if (provider === "gemini") return "Google Gemini";
  if (provider === "openai") return "OpenAI";
  if (provider === "minimax") return "MiniMax";
  return "DeepSeek";
}

type WorkflowAccess =
  | {
      workflow: WorkflowRecord;
      allowEdit: boolean;
      isOwner: boolean;
    }
  | null;

type HtmlTemplateZoneMapping = Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;

const HTML_ZONE_ROLE_VALUES = new Set([
  "title",
  "subtitle",
  "executive_summary",
  "facts",
  "analysis",
  "risks",
  "clauses",
  "questions",
  "recommendations",
  "conclusion",
  "free",
]);

const HTML_ZONE_FORMAT_VALUES = new Set(["text", "html", "table", "list", "title", "aside", "footer"]);

type PipeModelAuditItem = {
  pipe_id: string;
  description: string;
  current_model: string;
  suggested_model: string;
  risk_level: "low" | "medium" | "high";
  reason: string;
  apply: boolean;
};

type PipeLlmModelBlock = {
  pipe_id: string;
  description: string;
  current_model: string;
  prompt_excerpt: string;
  prompt_length: number;
};

function isFlowConfigLike(value: unknown): value is { version: 1; steps: never[]; pipelex_mthds?: string; docx_template_id?: string; html_template_document_id?: string; html_template_project_id?: string; html_template_zone_mapping?: HtmlTemplateZoneMapping } {
  return !!value && typeof value === "object" && !Array.isArray(value) && (value as { version?: unknown }).version === 1 && Array.isArray((value as { steps?: unknown }).steps);
}

function parsePipelexStringField(section: string, key: string): string | undefined {
  const simple = section.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"));
  if (simple) return simple[1];
  const single = section.match(new RegExp(`^${key}\\s*=\\s*'([^']*)'`, "m"));
  return single?.[1];
}

function parsePipelexPromptField(section: string): string {
  const triple = section.match(/^prompt\s*=\s*("""|''')([\s\S]*?)\1/m);
  if (triple) return triple[2].trim();
  return parsePipelexStringField(section, "prompt") ?? "";
}

function extractPipeLlmModelBlocks(method: string): PipeLlmModelBlock[] {
  const headers = Array.from(method.matchAll(/^\[pipe\.([A-Za-z0-9_]+)]\s*$/gm));
  const blocks: PipeLlmModelBlock[] = [];
  for (let index = 0; index < headers.length; index++) {
    const header = headers[index];
    const start = header.index ?? 0;
    const end = index + 1 < headers.length ? headers[index + 1].index ?? method.length : method.length;
    const section = method.slice(start, end);
    const type = parsePipelexStringField(section, "type");
    if (type !== "PipeLLM") continue;
    const prompt = parsePipelexPromptField(section);
    blocks.push({
      pipe_id: header[1],
      description: parsePipelexStringField(section, "description") ?? header[1],
      current_model: parsePipelexStringField(section, "model") ?? PIPELEX_GENERATE_DEFAULT_MODEL,
      prompt_excerpt: prompt.slice(0, 900),
      prompt_length: prompt.length,
    });
  }
  return blocks;
}

function heuristicModelSuggestion(block: PipeLlmModelBlock): PipeModelAuditItem {
  const id = block.pipe_id.toLowerCase();
  const description = block.description.toLowerCase();
  const text = `${id} ${description} ${block.prompt_excerpt.toLowerCase()}`;
  const isTemplateMapper = text.includes("template_orchestrator") || text.includes("adapter au template") || text.includes("zones");
  const isContentOrchestrator = text.includes("content_orchestrator") || text.includes("structurer le fond");
  const isFinalSynthesis = text.includes("synth") || text.includes("final") || text.includes("conclusion") || text.includes("verdict");
  const isLegalReasoning = text.includes("avocat") || text.includes("juridique") || text.includes("legal") || text.includes("clause") || text.includes("risque");
  const isExtraction = text.includes("extract") || text.includes("extraire") || text.includes("snapshot") || text.includes("cartograph") || text.includes("evidence") || text.includes("faits");

  let suggested_model = block.current_model;
  let risk_level: PipeModelAuditItem["risk_level"] = "low";
  let reason = "Modele conserve : le bloc semble porter la qualite juridique principale.";

  if (isTemplateMapper) {
    suggested_model = "gpt-6-luna";
    risk_level = "low";
    reason = "Adaptation de JSON vers zones HTML : tache surtout structurelle, bon candidat pour un modele plus leger.";
  } else if (isContentOrchestrator || isFinalSynthesis) {
    suggested_model = "gpt-6.1-terra";
    risk_level = "medium";
    reason = "Synthese/orchestration : GPT-6.1 Terra reduit le cout et la latence tout en gardant un niveau adapte a l'arbitrage du fond.";
  } else if (isExtraction) {
    suggested_model = "gpt-6-luna";
    risk_level = isLegalReasoning ? "medium" : "low";
    reason = "Extraction et condensation : gros gain de cout/temps, risque limite si les prompts demandent citations et references.";
  } else if (isLegalReasoning) {
    suggested_model = "gpt-6.1-sol";
    risk_level = "high";
    reason = "Analyse juridique substantielle : mieux vaut garder le modele fort, sauf test manuel sur dossier peu sensible.";
  }

  if (!PIPELEX_MODEL_OPTIONS.includes(suggested_model as (typeof PIPELEX_MODEL_OPTIONS)[number])) {
    suggested_model = block.current_model;
  }

  return {
    pipe_id: block.pipe_id,
    description: block.description,
    current_model: block.current_model,
    suggested_model,
    risk_level,
    reason,
    apply: suggested_model !== block.current_model && risk_level !== "high",
  };
}

function extractJsonObjectFromText(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("No JSON object found.");
  return JSON.parse(candidate.slice(start, end + 1));
}

function extractResponseText(json: unknown): string {
  if (!json || typeof json !== "object") return "";
  const root = json as Record<string, unknown>;
  if (typeof root.output_text === "string") return root.output_text;
  const chunks: string[] = [];
  const output = Array.isArray(root.output) ? root.output : [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = Array.isArray((item as Record<string, unknown>).content)
      ? ((item as Record<string, unknown>).content as unknown[])
      : [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const value = part as Record<string, unknown>;
      if (typeof value.text === "string") chunks.push(value.text);
      if (typeof value.output_text === "string") chunks.push(value.output_text);
    }
  }
  return chunks.join("\n").trim();
}

function htmlTemplatePreviewWithZones(html: string): string {
  const zoneStyle = `<style id="mike-zone-debug-style">
[data-mike-zone-id]{position:relative!important;outline:2px solid #10b981!important;outline-offset:3px!important;background-image:linear-gradient(rgba(16,185,129,.08),rgba(16,185,129,.08))!important}
[data-mike-zone-id]::before{content:attr(data-mike-zone-id) " · " attr(data-mike-zone-kind);position:absolute;top:-22px;left:0;z-index:999999;background:#10b981;color:#fff;font:700 11px/1.2 Arial,sans-serif;padding:4px 6px;border-radius:4px;letter-spacing:0;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.16)}
</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${zoneStyle}</head>`);
  return `${zoneStyle}${html}`;
}

function defaultRoleForHtmlZone(zone: HtmlTemplateZone): string {
  const text = `${zone.id} ${zone.kind} ${zone.label} ${zone.preview}`.toLowerCase();
  if (zone.kind === "title" || text.includes("titre") || text.includes("title")) return "title";
  if (text.includes("sous") || text.includes("subtitle")) return "subtitle";
  if (text.includes("risque") || text.includes("risk")) return "risks";
  if (text.includes("clause")) return "clauses";
  if (text.includes("question")) return "questions";
  if (text.includes("recommand") || text.includes("action")) return "recommendations";
  if (text.includes("conclu")) return "conclusion";
  if (text.includes("fait") || text.includes("fact")) return "facts";
  if (text.includes("resume") || text.includes("synth")) return "executive_summary";
  return zone.kind === "table" ? "risks" : zone.kind === "list" ? "recommendations" : "analysis";
}

function defaultFormatForHtmlZone(zone: HtmlTemplateZone): string {
  return zone.kind === "title" || zone.kind === "text" || zone.kind === "footer" ? zone.kind : zone.kind;
}

function normalizeHtmlZoneAutoMapping(raw: unknown, zones: HtmlTemplateZone[], current: HtmlTemplateZoneMapping = {}): HtmlTemplateZoneMapping {
  const mappingRaw = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as { mapping?: unknown }).mapping
    : null;
  const mappingObject = mappingRaw && typeof mappingRaw === "object" && !Array.isArray(mappingRaw)
    ? mappingRaw as Record<string, unknown>
    : {};
  const next: HtmlTemplateZoneMapping = {};
  for (const zone of zones) {
    const entry = mappingObject[zone.id];
    const object = entry && typeof entry === "object" && !Array.isArray(entry)
      ? entry as Record<string, unknown>
      : {};
    const role = typeof object.role === "string" && HTML_ZONE_ROLE_VALUES.has(object.role)
      ? object.role
      : current[zone.id]?.role ?? defaultRoleForHtmlZone(zone);
    const format = typeof object.format === "string" && HTML_ZONE_FORMAT_VALUES.has(object.format)
      ? object.format
      : current[zone.id]?.format ?? defaultFormatForHtmlZone(zone);
    const instruction = typeof object.instruction === "string"
      ? object.instruction.trim()
      : current[zone.id]?.instruction ?? "";
    const disabled = typeof object.disabled === "boolean"
      ? object.disabled
      : current[zone.id]?.disabled ?? false;
    next[zone.id] = { role, format, instruction, disabled };
  }
  return next;
}

function compactWorkflowContextForHtmlMapping(flowConfig: { version: 1; steps: never[]; pipelex_mthds?: string }, title: string): string {
  const method = flowConfig.pipelex_mthds?.trim()
    || flowConfigWithStoredMthds(flowConfig, title).pipelex_mthds
    || "";
  if (!method.trim()) return "";

  const sections = method
    .split(/\n(?=\[pipe\.[^\]]+\])/g)
    .map((section) => {
      const id = section.match(/^\[pipe\.([^\]]+)\]/m)?.[1] ?? "";
      const type = parsePipelexStringField(section, "type") ?? "";
      const description = parsePipelexStringField(section, "description") ?? "";
      const prompt = section.match(/prompt\s*=\s*("""|''')([\s\S]*?)\1/m)?.[2]?.trim() ?? "";
      return [
        id ? `pipe=${id}` : "",
        type ? `type=${type}` : "",
        description ? `description=${description}` : "",
        prompt ? `prompt_excerpt=${prompt.slice(0, 900)}` : "",
      ].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n\n---\n\n");

  return sections.slice(0, 10_000);
}

function detectWorkflowAnglesForHtmlMapping(context: string): string[] {
  const lower = context.toLowerCase();
  const candidates = [
    ["avocat", /\bavocat\b|lawyer|juridique|legal/],
    ["froussard", /froussard|prudent|cautious|anxieux|pire scénario|pire scenario|fearful/],
    ["stratège", /strat[eè]ge|strategist|business|strat[ée]gique/],
    ["client", /\bclient\b|d[ée]cideur|executive/],
  ] as const;
  const found = candidates
    .filter(([, pattern]) => pattern.test(lower))
    .map(([label]) => label);
  return Array.from(new Set(found));
}

function mappingMentionsAngle(mapping: HtmlTemplateZoneMapping, angle: string): boolean {
  const normalized = angle.toLowerCase();
  return Object.values(mapping).some((entry) => {
    const text = `${entry.role} ${entry.format} ${entry.instruction ?? ""}`.toLowerCase();
    return text.includes(normalized);
  });
}

function reinforceAngleMapping(zones: HtmlTemplateZone[], mapping: HtmlTemplateZoneMapping, angles: string[]): HtmlTemplateZoneMapping {
  const usefulAngles = angles.filter((angle) => angle === "avocat" || angle === "froussard" || angle === "stratège");
  if (usefulAngles.length < 2 || usefulAngles.every((angle) => mappingMentionsAngle(mapping, angle))) return mapping;

  const next: HtmlTemplateZoneMapping = { ...mapping };
  const titleZones = zones.filter((zone) => zone.kind === "title" || zone.kind === "text");
  const bodyZones = zones.filter((zone) => {
    const entry = next[zone.id];
    if (entry?.disabled) return false;
    return zone.kind === "html" || zone.kind === "aside" || zone.kind === "list" || zone.kind === "text";
  });

  const candidateBodies = bodyZones
    .filter((zone) => {
      const entry = next[zone.id];
      const text = `${zone.id} ${zone.label} ${zone.preview} ${entry?.role ?? ""} ${entry?.instruction ?? ""}`.toLowerCase();
      return !text.includes("date") && !text.includes("auteur") && !text.includes("author") && !text.includes("footer") && !text.includes("référence") && !text.includes("reference");
    })
    .slice(0, usefulAngles.length);

  candidateBodies.forEach((zone, index) => {
    const angle = usefulAngles[index];
    const label = angle === "stratège" ? "stratège" : angle;
    next[zone.id] = {
      role: "analysis",
      format: zone.kind === "list" ? "list" : zone.kind === "aside" ? "aside" : "html",
      instruction: `Corps de l'analyse ${label}. Utiliser uniquement le contenu correspondant a cet angle du workflow.`,
      disabled: false,
    };

    const zoneIndex = zones.findIndex((item) => item.id === zone.id);
    const previousTitle = [...titleZones].reverse().find((titleZone) => {
      const titleIndex = zones.findIndex((item) => item.id === titleZone.id);
      return titleIndex >= 0 && titleIndex < zoneIndex && !next[titleZone.id]?.disabled;
    });
    if (previousTitle && !mappingMentionsAngle({ [previousTitle.id]: next[previousTitle.id] }, label)) {
      next[previousTitle.id] = {
        role: "subtitle",
        format: "title",
        instruction: `Titre de l'analyse ${label}.`,
        disabled: false,
      };
    }
  });

  return next;
}

function normalizeAuditItems(raw: unknown, fallback: PipeModelAuditItem[]): PipeModelAuditItem[] {
  const rawItems = Array.isArray((raw as { items?: unknown })?.items) ? (raw as { items: unknown[] }).items : [];
  const fallbackById = new Map(fallback.map((item) => [item.pipe_id, item]));
  const items: PipeModelAuditItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const pipeId = typeof (entry as { pipe_id?: unknown }).pipe_id === "string" ? (entry as { pipe_id: string }).pipe_id : "";
    const base = fallbackById.get(pipeId);
    if (!base) continue;
    let suggested = typeof (entry as { suggested_model?: unknown }).suggested_model === "string"
      ? resolveModel((entry as { suggested_model: string }).suggested_model, base.suggested_model)
      : base.suggested_model;
    if (!PIPELEX_MODEL_OPTIONS.includes(suggested as (typeof PIPELEX_MODEL_OPTIONS)[number])) {
      suggested = base.suggested_model;
    }
    const risk = (entry as { risk_level?: unknown }).risk_level;
    const riskLevel = risk === "low" || risk === "medium" || risk === "high" ? risk : base.risk_level;
    items.push({
      pipe_id: pipeId,
      description: base.description,
      current_model: base.current_model,
      suggested_model: suggested,
      risk_level: riskLevel,
      reason: typeof (entry as { reason?: unknown }).reason === "string" ? (entry as { reason: string }).reason : base.reason,
      apply: typeof (entry as { apply?: unknown }).apply === "boolean"
        ? (entry as { apply: boolean }).apply
        : suggested !== base.current_model && riskLevel !== "high",
    });
  }
  return items.length === fallback.length ? items : fallback;
}

function replacePipeLlmModels(method: string, changes: { pipe_id: string; model: string }[]): string {
  const changeMap = new Map(
    changes
      .map((change) => ({ pipe_id: change.pipe_id?.trim(), model: resolveModel(change.model, "") }))
      .filter((change) => change.pipe_id && change.model)
      .map((change) => [change.pipe_id, change.model]),
  );
  if (!changeMap.size) return method;

  const headers = Array.from(method.matchAll(/^\[pipe\.([A-Za-z0-9_]+)]\s*$/gm));
  let output = "";
  for (let index = 0; index < headers.length; index++) {
    const header = headers[index];
    const start = header.index ?? 0;
    const end = index + 1 < headers.length ? headers[index + 1].index ?? method.length : method.length;
    if (index === 0) output += method.slice(0, start);
    const pipeId = header[1];
    let section = method.slice(start, end);
    const model = changeMap.get(pipeId);
    if (model && parsePipelexStringField(section, "type") === "PipeLLM") {
      if (/^model\s*=/m.test(section)) {
        section = section.replace(/^model\s*=\s*["'][^"']*["']/m, `model = "${model}"`);
      } else {
        section = section.replace(/^(output\s*=\s*["'][^"']*["']\s*)$/m, `$1\nmodel = "${model}"`);
      }
    }
    output += section;
  }
  return output || method;
}

function preserveExistingPipeLlmModels(currentMethod: string, nextMethod: string): string {
  const currentBlocks = extractPipeLlmModelBlocks(currentMethod);
  if (!currentBlocks.length) return nextMethod;
  const nextPipeIds = new Set(
    Array.from(nextMethod.matchAll(/^\[pipe\.([A-Za-z0-9_]+)]\s*$/gm)).map((match) => match[1]),
  );
  const changes = currentBlocks
    .filter((block) => nextPipeIds.has(block.pipe_id))
    .map((block) => ({ pipe_id: block.pipe_id, model: block.current_model }));
  return replacePipeLlmModels(nextMethod, changes);
}

function htmlTemplateInstructionForPipelex(variables: HtmlTemplateVariables, zones: HtmlTemplateZone[] = [], mapping?: HtmlTemplateZoneMapping): string {
  if (zones.length) {
    const zoneLines = zones.map((zone) => {
      const mapped = mapping?.[zone.id];
      return `- ${zone.id}: kind=${zone.kind}; label="${zone.label}"; required=${zone.required}; disabled=${mapped?.disabled === true}; role=${mapped?.role || "free"}; format=${mapped?.format || zone.kind}; instruction="${mapped?.instruction || ""}"`;
    });
    return `HTML template selected in neutral-zone mode.
You MUST add two final PipeLLM orchestrators, in this order:
1. "content_orchestrator" with description "Structurer le fond".
2. "template_orchestrator" with description "Adapter au template HTML".

content_orchestrator is the business/content normalizer. It must consume useful previous extraction, analysis, persona, parallel, and synthesis outputs. It must return only a strict JSON object, no markdown, no commentary. This JSON must be rich and template-independent: title, subtitle, executive_summary, factual_background, analyses, risks, clauses, questions, recommendations, conclusion.

template_orchestrator is the visual-zone adapter. It must consume ONLY the content_orchestrator JSON output. It must return only strict JSON with this shape:
{
  "zones": {
    "zone_1": "text or safe simple HTML depending on the zone format",
    "zone_2": "<p>...</p>"
  }
}

Selected template zones and user mapping:
${zoneLines.join("\n")}

Rules:
- Output every required zone id listed above in zones.
- For format/kind title, text, footer: output plain text, no HTML.
- For format/kind html, aside: output simple HTML using only p, ul, li, h2, h3, strong.
- For format/kind table: output a complete simple HTML table.
- For format/kind list: output a simple ul/li HTML list.
- For disabled=true zones: output exactly "__MIKE_ZONE_UNUSED__". Mike will remove that visual block from the rendered HTML.
- The role tells you what substance goes into that visual slot. If role is free, infer from the zone label and user request.
- Do not output legacy variables such as analysis_html, risk_table_html, or title outside the zones object.
- If the user asks for personas, angles, or several analyses, distribute them into the mapped zones when possible; otherwise combine them inside the most relevant html zone with clear headings.
Required orchestration pattern:
  { pipe = "content_orchestrator", result = "content_json" },
  { pipe = "template_orchestrator", result = "final_result" }
The final step of the main PipeSequence must be { pipe = "template_orchestrator", result = "final_result" } or equivalent.
Do not put generated HTML in text/title/footer zones. Mike will render the selected HTML template deterministically after Pipelex.`;
  }

  const escaped = variables.escaped.join(", ") || "none";
  const raw = variables.raw.join(", ") || "none";
  const all = Array.from(new Set([...variables.escaped, ...variables.raw])).sort();
  return `HTML template selected.
You MUST add two final PipeLLM orchestrators, in this order:
1. "content_orchestrator" with description "Structurer le fond".
2. "template_orchestrator" with description "Adapter au template HTML".

content_orchestrator is the business/content normalizer. It must consume the useful outputs of the previous extraction, analysis, persona, parallel, and synthesis pipes. It must return only a strict JSON object, no markdown, no commentary. This JSON must be rich and template-independent: title, subtitle, executive_summary, factual_background, analyses, risks, clauses, questions, recommendations, conclusion. It may contain nested objects and arrays with substantial paragraphs, not only tiny variables.

template_orchestrator is the visual/template adapter. It must consume ONLY the content_orchestrator JSON output. It must return only a strict JSON object, no markdown, no commentary, containing exactly the generic variables needed by the selected HTML template and helper arrays where useful.

All earlier pipes are business/content pipes and should not try to match the HTML template directly.
Required escaped variables: ${escaped}.
Required raw/helper variables: ${raw}.
Available backend helpers:
- If raw/helper variables include risk_table_html, return a risks array with objects containing risk/risque, severity/gravite, probability/probabilite, recommendation/action. Mike will build the HTML table.
- If raw/helper variables include clauses_table_html, return a clauses array with objects containing clause/theme, issue/point, recommendation/action. Mike will build the HTML table.
- If raw/helper variables include questions_html, return questions as an array of strings. Mike will build the HTML list.
- If raw/helper variables include recommendations_html, return recommendations as an array of strings. Mike will build the HTML list.
- If raw/helper variables include introduction_html, facts_html, analysis_html or conclusion_html, provide simple HTML strings using only p, ul, li, h2, h3, strong.
Direct JSON keys expected by the template: ${all.join(", ") || "none"}.
The template variables are generic visual slots. Adapt the requested substance into those slots instead of inventing new template-specific keys.
If the user asks for personas, angles, or several analyses, combine them inside analysis_html with clear headings.
Required orchestration pattern:
- extraction/content pipes produce their normal outputs.
- parallel or persona pipes produce their normal outputs.
- content_orchestrator receives those outputs and produces a stable rich content JSON.
- template_orchestrator receives the content_orchestrator output and produces the final JSON object for the template.
The last two steps of the main PipeSequence must be equivalent to:
  { pipe = "content_orchestrator", result = "content_json" },
  { pipe = "template_orchestrator", result = "final_result" }
The final step of the main PipeSequence must be { pipe = "template_orchestrator", result = "final_result" } or equivalent.
The UI should show these pipes as "Structurer le fond" and "Adapter au template HTML" through their descriptions.
Keep the final PipeLLM prompt concise enough that the .mthds bundle is complete and valid TOML.
Do not put generated HTML in normal escaped variables. Mike will render the selected HTML template deterministically after Pipelex.`;
}

function validateHtmlTemplateOrchestrator(method: string, variables: HtmlTemplateVariables, zones: HtmlTemplateZone[] = []): string | null {
  const expected = new Set([...variables.escaped, ...variables.raw]);
  const lowered = method.toLowerCase();
  if (!/\[pipe\.content_orchestrator]/i.test(method)) {
    return 'Template HTML selected: the generated .mthds must include a PipeLLM named "content_orchestrator" before "template_orchestrator".';
  }
  if (!/\[pipe\.template_orchestrator]/i.test(method)) {
    return 'Template HTML selected: the generated .mthds must include a final PipeLLM named "template_orchestrator".';
  }
  const contentSection = method.match(/\[pipe\.content_orchestrator]\s*([\s\S]*?)(?=\n\[pipe\.|\s*$)/i)?.[1] ?? "";
  if (!/type\s*=\s*"PipeLLM"/i.test(contentSection)) {
    return 'Template HTML selected: "content_orchestrator" must be a PipeLLM.';
  }
  if (!/json/i.test(contentSection)) {
    return 'Template HTML selected: "content_orchestrator" prompt must explicitly produce strict JSON.';
  }
  for (const required of ["executive_summary", "factual_background", "analyses", "risks", "clauses", "questions", "recommendations", "conclusion"]) {
    if (!contentSection.toLowerCase().includes(required)) {
      return `Template HTML selected: "content_orchestrator" must produce a rich content JSON including "${required}".`;
    }
  }
  const orchestratorSection = method.match(/\[pipe\.template_orchestrator]\s*([\s\S]*?)(?=\n\[pipe\.|\s*$)/i)?.[1] ?? "";
  if (!/type\s*=\s*"PipeLLM"/i.test(orchestratorSection)) {
    return 'Template HTML selected: "template_orchestrator" must be a PipeLLM.';
  }
  if (!/json/i.test(orchestratorSection)) {
    return 'Template HTML selected: "template_orchestrator" prompt must explicitly produce strict JSON.';
  }
  if (!/template_orchestrator/i.test(method.match(/steps\s*=\s*\[[\s\S]*?]/i)?.[0] ?? method)) {
    return 'Template HTML selected: "template_orchestrator" must be part of the main execution sequence.';
  }
  const stepsText = method.match(/steps\s*=\s*\[[\s\S]*?]/i)?.[0] ?? "";
  const contentIndex = stepsText.toLowerCase().indexOf("content_orchestrator");
  const templateIndex = stepsText.toLowerCase().indexOf("template_orchestrator");
  if (contentIndex < 0 || templateIndex < 0 || contentIndex > templateIndex) {
    return 'Template HTML selected: the main PipeSequence must run "content_orchestrator" before "template_orchestrator".';
  }
  if (!orchestratorSection.toLowerCase().includes("content_json")) {
    return 'Template HTML selected: "template_orchestrator" must consume the content_orchestrator result, preferably named "content_json".';
  }
  if (zones.length) {
    if (!orchestratorSection.toLowerCase().includes("zones")) {
      return 'Template HTML selected: "template_orchestrator" must output a strict JSON object with a "zones" object.';
    }
    const expectedZones = zones.filter((zone) => zone.required !== false);
    const mentionedZones = expectedZones.filter((zone) => lowered.includes(zone.id.toLowerCase()));
    const minimumZoneMentions = Math.min(3, Math.max(1, expectedZones.length));
    if (mentionedZones.length < minimumZoneMentions) {
      return `Template HTML selected: "template_orchestrator" must mention required template zones (${expectedZones.map((zone) => zone.id).join(", ")}).`;
    }
    return null;
  }
  const expectedMentions = Array.from(expected).filter((name) => lowered.includes(name.toLowerCase()));
  const minimumMentions = Math.min(3, Math.max(1, expected.size));
  if (expectedMentions.length < minimumMentions) {
    return `Template HTML selected: "template_orchestrator" must mention the generic template variables it outputs (${Array.from(expected).join(", ")}).`;
  }
  return null;
}

function withWorkflowAccess<T extends Record<string, unknown>>(
  workflow: T,
  access: { allowEdit: boolean; isOwner: boolean; sharedByName?: string | null },
) {
  return {
    ...workflow,
    allow_edit: access.allowEdit,
    is_owner: access.isOwner,
    shared_by_name: access.sharedByName ?? null,
  };
}

async function resolveWorkflowAccess(
  workflowId: string,
  userId: string,
  userEmail: string | null | undefined,
  db: Db,
): Promise<WorkflowAccess> {
  const { data: workflow } = await db
    .from("workflows")
    .select("*")
    .eq("id", workflowId)
    .single();
  if (!workflow) return null;
  const workflowRecord = workflow as WorkflowRecord;
  if (workflowRecord.user_id === userId) {
    return { workflow: workflowRecord, allowEdit: true, isOwner: true };
  }

  const normalizedUserEmail = (userEmail ?? "").trim().toLowerCase();
  if (!normalizedUserEmail) return null;

  const { data: share } = await db
    .from("workflow_shares")
    .select("allow_edit")
    .eq("workflow_id", workflowId)
    .eq("shared_with_email", normalizedUserEmail)
    .maybeSingle();
  if (!share) return null;

  return { workflow: workflowRecord, allowEdit: !!share.allow_edit, isOwner: false };
}

// GET /workflows
workflowsRouter.get("/", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string;
  const { type } = req.query as { type?: string };
  const db = createServerSupabase();

  // Own workflows
  let ownQuery = db
    .from("workflows")
    .select("*")
    .eq("user_id", userId)
    .eq("is_system", false)
    .order("created_at", { ascending: false });
  if (type) ownQuery = ownQuery.eq("type", type);
  const { data: own, error: ownErr } = await ownQuery;
  if (ownErr) return void res.status(500).json({ detail: ownErr.message });

  // Shared workflows (where the current user's email appears in workflow_shares)
  const normalizedUserEmail = userEmail.trim().toLowerCase();
  const { data: shares } = await db
    .from("workflow_shares")
    .select("workflow_id, shared_by_user_id, allow_edit")
    .eq("shared_with_email", normalizedUserEmail);

  let sharedWorkflows: Record<string, unknown>[] = [];
  if (shares && shares.length > 0) {
    const sharedIds = shares.map((s) => s.workflow_id);
    let sharedQuery = db.from("workflows").select("*").in("id", sharedIds);
    if (type) sharedQuery = sharedQuery.eq("type", type);
    const { data: wfs } = await sharedQuery;

    if (wfs && wfs.length > 0) {
      // Fetch sharer profiles
      const sharerIds = [...new Set(shares.map((s) => s.shared_by_user_id).filter(Boolean))];
      const { data: profiles } = sharerIds.length > 0
        ? await db.from("user_profiles").select("user_id, display_name").in("user_id", sharerIds)
        : { data: [] };

      // Fetch sharer emails via admin client
      const admin = getAdminClient();
      const { data: authData } = await admin.auth.admin.listUsers({ perPage: 1000 });
      const authUsers = authData?.users ?? [];

      sharedWorkflows = wfs.map((wf) => {
        const share = shares.find((s) => s.workflow_id === wf.id);
        const sharerId = share?.shared_by_user_id;
        const profile = profiles?.find((p) => p.user_id === sharerId);
        const authUser = authUsers.find((u) => u.id === sharerId);
        const shared_by_name = profile?.display_name || authUser?.email || null;
        return withWorkflowAccess(wf, {
          allowEdit: !!share?.allow_edit,
          isOwner: false,
          sharedByName: shared_by_name,
        });
      });
    }
  }

  const ownWithFlag = (own ?? []).map((wf) =>
    withWorkflowAccess(wf, { allowEdit: true, isOwner: true }),
  );
  res.json([...ownWithFlag, ...sharedWorkflows]);
});

// POST /workflows
workflowsRouter.post("/", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { title, type, prompt_md, columns_config, flow_config, practice } = req.body as {
    title: string;
    type: string;
    prompt_md?: string;
    columns_config?: unknown;
    flow_config?: unknown;
    practice?: string | null;
  };
  if (!title?.trim())
    return void res.status(400).json({ detail: "title is required" });
  if (!["assistant", "tabular", "flow"].includes(type))
    return void res
      .status(400)
      .json({ detail: "type must be 'assistant', 'tabular', or 'flow'" });

  const db = createServerSupabase();
  const { data, error } = await db
    .from("workflows")
    .insert({
      user_id: userId,
      title: title.trim(),
      type,
      prompt_md: prompt_md ?? null,
      columns_config: columns_config ?? null,
      flow_config: flow_config ?? null,
      practice: practice ?? null,
      is_system: false,
    })
    .select("*")
    .single();
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(201).json(data);
});

// GET /workflows/canvas-tools
workflowsRouter.get("/canvas-tools", requireAuth, async (_req, res) => {
  res.json(
    Object.entries(CANVAS_TOOL_REGISTRY).map(([id, tool]) => ({
      id,
      label: tool.label,
      executable: tool.executable,
      instruction: tool.instruction,
    })),
  );
});

// POST /workflows/render-html-template
workflowsRouter.post("/render-html-template", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const {
      project_id,
      template_document_id,
      data_json,
      output_title,
      save_to_project,
    } = req.body as {
      project_id?: string;
      template_document_id?: string;
      data_json?: unknown;
      output_title?: string;
      save_to_project?: boolean;
    };
    if (!project_id?.trim()) return void res.status(400).json({ detail: "project_id is required" });
    if (!template_document_id?.trim()) return void res.status(400).json({ detail: "template_document_id is required" });

    const db = createServerSupabase();
    const rendered = await renderHtmlTemplateForProject({
      db,
      userId,
      userEmail,
      projectId: project_id.trim(),
      templateDocumentId: template_document_id.trim(),
      data: data_json ?? {},
      outputTitle: output_title,
      saveToProject: save_to_project === true,
    });
    res.json(rendered);
  } catch (error) {
    res.status(400).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

async function handleWorkflowUpdate(req: import("express").Request, res: import("express").Response) {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { workflowId } = req.params;
  const updates: Record<string, unknown> = {};
  if (req.body.title != null) updates.title = req.body.title;
  if (req.body.prompt_md != null) updates.prompt_md = req.body.prompt_md;
  if (req.body.columns_config != null)
    updates.columns_config = req.body.columns_config;
  if (req.body.flow_config != null) updates.flow_config = req.body.flow_config;
  if ("practice" in req.body) updates.practice = req.body.practice ?? null;

  const db = createServerSupabase();
  const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
  if (!access || access.workflow.is_system || !access.allowEdit) {
    return void res
      .status(404)
      .json({ detail: "Workflow not found or not editable" });
  }
  if (updates.flow_config != null && access.workflow.type === "flow" && isFlowConfigLike(updates.flow_config)) {
    updates.flow_config = flowConfigWithStoredMthds(
      updates.flow_config,
      typeof updates.title === "string"
        ? updates.title
        : typeof access.workflow.title === "string"
          ? access.workflow.title
          : "Mike Canvas Pipelex Workflow",
    );
  }
  const { data, error } = await db
    .from("workflows")
    .update(updates)
    .eq("id", workflowId)
    .eq("is_system", false)
    .select("*")
    .single();
  if (error || !data)
    return void res
      .status(404)
      .json({ detail: "Workflow not found or not editable" });
  res.json(
    withWorkflowAccess(data, {
      allowEdit: access.allowEdit,
      isOwner: access.isOwner,
    }),
  );
}

// PUT /workflows/:workflowId
workflowsRouter.put("/:workflowId", requireAuth, handleWorkflowUpdate);

// PATCH /workflows/:workflowId
workflowsRouter.patch("/:workflowId", requireAuth, handleWorkflowUpdate);

// DELETE /workflows/:workflowId
workflowsRouter.delete("/:workflowId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const db = createServerSupabase();
  const { error } = await db
    .from("workflows")
    .delete()
    .eq("id", workflowId)
    .eq("user_id", userId)
    .eq("is_system", false);
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(204).send();
});

// POST /workflows/:workflowId/pipelex-map
workflowsRouter.post("/:workflowId/pipelex-map", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access) return void res.status(404).json({ detail: "Workflow not found" });
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const flowConfig = req.body?.flow_config ?? access.workflow.flow_config;
    if (!flowConfig || typeof flowConfig !== "object") {
      return void res.status(400).json({ detail: "flow_config is required" });
    }

    console.info("[workflows] pipelex_map_requested", {
      workflow_id: workflowId,
      user_id: userId,
      uses_body_flow_config: !!req.body?.flow_config,
    });

    const result = await mapFlowWithPipelex({
      flow: flowConfig as { version: 1; steps: never[] },
      title: typeof access.workflow.title === "string" ? access.workflow.title : "Mike Canvas Pipelex Map",
    });
    res.json(result);
  } catch (error) {
    console.error("[workflows] pipelex_map_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/:workflowId/pipelex-generate
workflowsRouter.post("/:workflowId/pipelex-generate", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const { prompt, model, allowed_tools, docx_template_id, html_template_document_id, html_template_project_id, html_template_zone_mapping } = req.body as {
      prompt?: string;
      model?: string;
      allowed_tools?: unknown;
      docx_template_id?: string;
      html_template_document_id?: string;
      html_template_project_id?: string;
      html_template_zone_mapping?: HtmlTemplateZoneMapping;
    };
    if (!prompt?.trim()) return void res.status(400).json({ detail: "prompt is required" });

    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access || !access.allowEdit) {
      return void res.status(404).json({ detail: "Workflow not found or not editable" });
    }
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const selectedModel = resolveModel(model, PIPELEX_GENERATE_DEFAULT_MODEL);
    const apiKeys = await getUserApiKeys(userId, db);
    if (!hasApiKeyForModel(selectedModel, apiKeys)) {
      return void res.status(400).json({
        detail: `Workflow creator uses ${selectedModel}. Configure a ${providerNameForModel(selectedModel)} API key in Mike settings first.`,
      });
    }

    console.info("[workflows] pipelex_generate_requested", {
      workflow_id: workflowId,
      user_id: userId,
      model: selectedModel,
      prompt_length: prompt.length,
    });
    const allowedToolIds = normalizeAllowedCanvasTools(allowed_tools);
    const allowedToolsPrompt = canvasToolPromptSection(allowedToolIds);
    const docxTemplate = await loadDocxAnalysisTemplate(db, userId, docx_template_id);
    const templatePrompt = docxTemplate ? templateInstructionForPipelex(docxTemplate) : "";
    const htmlTemplate = html_template_document_id?.trim() && html_template_project_id?.trim()
      ? await loadHtmlTemplateDocument({
          db,
          userId,
          userEmail,
          projectId: html_template_project_id.trim(),
          documentId: html_template_document_id.trim(),
        })
      : null;
    const htmlTemplatePrompt = htmlTemplate ? htmlTemplateInstructionForPipelex(htmlTemplate.variables, htmlTemplate.zones, html_template_zone_mapping) : "";

    const systemPrompt = `You generate Pipelex MTHDS bundles for Mike Canvas.
Return only a raw .mthds/TOML bundle, no markdown and no JSON.

${allowedToolsPrompt}

${templatePrompt}

${htmlTemplatePrompt}

Required shape:
- domain must be "mike_canvas".
- define [concept] with DocumentText, UserSelection, CanvasResult.
- main_pipe must point to the actual Pipelex entry pipe.
- Use PipeLLM for AI work.
- Use PipeSequence for multi-step chains.
- Use PipeCondition for user-choice routing.
- Use PipeParallel when several independent analyses can run from the same compact input, then synthesize after the parallel block.
- Use model = "gpt-6.1-sol" inside PipeLLM pipes by default, unless the user explicitly requested another model. Use gpt-6-astra only when the user explicitly wants maximum capability, gpt-6.1-terra for cost-conscious synthesis, and gpt-6-luna for lightweight extraction or formatting. For complex legal analysis, content_orchestrator, and template_orchestrator, do not downgrade to "$writing-factual-cheap".
- Inputs should use DocumentText for documents and UserSelection for a user choice.
- Prompt variables must use Pipelex @variable references, for example @documents, @analyse, @facts.

Rules:
- For legal document workflows, include documents input unless the user explicitly asks for no document.
- For substantive legal workflows, prefer real decomposition: extract facts first, then analyze risks/clauses, then synthesize.
- Optimize context aggressively: do not pass the full DocumentText into every later PipeLLM by default.
- Prefer a "source condensation" pattern: one or more early extraction pipes read @documents and produce compact, quoted, reusable outputs such as facts, clause_map, risk_evidence, or obligations.
- Later analysis/synthesis pipes should consume those compact outputs instead of @documents whenever possible.
- Only a pipe that genuinely needs to inspect the original full contract should declare documents = "DocumentText" and include @documents in its prompt.
- If later steps need textual support, make the extraction step carry short clause excerpts/references so the later steps can work without the full contract.
- If there are choices, make the main pipe a PipeCondition whose outcomes route to PipeLLM or PipeSequence pipes.
- If there is a linear multi-step process, make the main pipe a PipeSequence.
- If three analyses are independent, put them inside a PipeParallel with branches = [{ pipe = "...", result = "..." }], add_each_output = true, then add a later synthesis PipeLLM that consumes those branch results.
- In PipeSequence, give each step a result name that later prompts can reference as an input.
- For later PipeLLM pipes in a legal sequence, add only the previous sequence results that the prompt explicitly uses.
- Pipelex prompt sigil rule: when using @variable, put it alone on its own line. Never write inline text like "from @documents". Use:
  Text before.
  @documents
  Text after.
- If you need a variable inline inside a sentence, use $variable instead of @variable.
- Use stable ASCII pipe ids.
- Prefer French descriptions/prompts when the user's prompt is French.
- Do not invent Mike JSON, UI node types, unavailable tools, or unsupported Pipelex pipe types.
- If a DOCX analysis template is selected, the final output pipe must return only the JSON object required by the template. Do not wrap it in markdown.
- If an HTML template is selected, always add two final PipeLLM pipes: "content_orchestrator" with description "Structurer le fond", then "template_orchestrator" with description "Adapter au template HTML".
- When an HTML template is selected, do not make earlier business/persona/analysis pipes output the final template JSON. They should produce useful content outputs; content_orchestrator normalizes the substance into a rich template-independent content JSON, then template_orchestrator maps that JSON into the generic template variables.

Minimal valid sequence pattern:
domain      = "mike_canvas"
description = "Contract analysis"
main_pipe   = "main_sequence"

[concept]
DocumentText  = "Plain text extracted from one or more Mike documents"
UserSelection = "A user selection captured before workflow execution"
CanvasResult  = "The final text result produced by a Canvas prompt"

[pipe]

[pipe.main_sequence]
type        = "PipeSequence"
description = "Run the analysis chain"
inputs      = { documents = "DocumentText" }
output      = "CanvasResult"
steps       = [
  { pipe = "prompt_facts", result = "facts_with_quotes" },
  { pipe = "prompt_final", result = "final_analysis" },
]

[pipe.prompt_facts]
type = "PipeLLM"
description = "Extract facts"
inputs = { documents = "DocumentText" }
output = "CanvasResult"
model = "gpt-6.1-sol"
prompt = """
Extract the key facts, obligations, deadlines, monetary terms, sensitive clauses,
and short supporting excerpts from:

@documents
"""

[pipe.prompt_final]
type = "PipeLLM"
description = "Final analysis"
inputs = { facts_with_quotes = "CanvasResult" }
output = "CanvasResult"
model = "gpt-6.1-sol"
prompt = """
Use only the extracted facts and supporting excerpts below:

@facts_with_quotes

Produce the final analysis.
"""`;

    const raw = await completeText({
      model: selectedModel,
      systemPrompt,
      user: `User Canvas request:\n${prompt.trim()}\n\n${allowedToolsPrompt}\n\n${templatePrompt}\n\n${htmlTemplatePrompt}`,
      maxTokens: 9000,
      apiKeys,
    });
    const method = extractMthdsBundle(raw);
    const orchestrationError = htmlTemplate ? validateHtmlTemplateOrchestrator(method, htmlTemplate.variables, htmlTemplate.zones) : null;
    if (orchestrationError) {
      return void res.status(422).json({
        detail: orchestrationError,
        pipelex: {
          ok: false,
          method,
          methodPath: "",
          stdout: "",
          stderr: "",
          error: orchestrationError,
        },
      });
    }
    const mapped = await validateMthdsBundle({ method });
    if (!mapped.ok) {
      return void res.status(422).json({
        detail: mapped.error ?? "Generated Pipelex bundle failed validation.",
        pipelex: mapped,
      });
    }
    const parsed = parseMthdsToFlowConfig(method);
    if (docxTemplate) parsed.docx_template_id = docxTemplate.id;
    if (htmlTemplate) {
      parsed.html_template_document_id = htmlTemplate.id;
      const templateProjectId = html_template_project_id?.trim();
      if (templateProjectId) parsed.html_template_project_id = templateProjectId;
      if (html_template_zone_mapping && Object.keys(html_template_zone_mapping).length) parsed.html_template_zone_mapping = html_template_zone_mapping;
    }
    await db
      .from("workflows")
      .update({ flow_config: parsed })
      .eq("id", workflowId)
      .eq("is_system", false);

    res.json({
      flow_config: parsed,
      pipelex: mapped,
    });
  } catch (error) {
    console.error("[workflows] pipelex_generate_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/:workflowId/pipelex-edit
workflowsRouter.post("/:workflowId/pipelex-edit", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const { instruction, flow_config, method: providedMethod, model, preview_only, allowed_tools, docx_template_id, html_template_document_id, html_template_project_id, html_template_zone_mapping } = req.body as {
      instruction?: string;
      flow_config?: unknown;
      method?: string;
      model?: string;
      preview_only?: boolean;
      allowed_tools?: unknown;
      docx_template_id?: string;
      html_template_document_id?: string;
      html_template_project_id?: string;
      html_template_zone_mapping?: HtmlTemplateZoneMapping;
    };
    if (!instruction?.trim() && !providedMethod?.trim()) {
      return void res.status(400).json({ detail: "instruction or method is required" });
    }

    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access || !access.allowEdit) {
      return void res.status(404).json({ detail: "Workflow not found or not editable" });
    }
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const flowConfig = (flow_config ?? access.workflow.flow_config) as { version: 1; steps: never[]; pipelex_mthds?: string; docx_template_id?: string; html_template_document_id?: string; html_template_project_id?: string; html_template_zone_mapping?: HtmlTemplateZoneMapping };
    if (!isFlowConfigLike(flowConfig)) return void res.status(400).json({ detail: "Valid flow_config is required" });
    const currentMethod = flowConfig.pipelex_mthds?.trim() || flowConfigWithStoredMthds(flowConfig, typeof access.workflow.title === "string" ? access.workflow.title : "Mike Canvas").pipelex_mthds;
    if (!currentMethod?.trim()) return void res.status(400).json({ detail: "No current MTHDS bundle could be built." });

    if (providedMethod?.trim()) {
      const method = preserveExistingPipeLlmModels(currentMethod, extractMthdsBundle(providedMethod));
      const selectedHtmlTemplateIdForValidation = typeof html_template_document_id === "string" && html_template_document_id.trim()
        ? html_template_document_id.trim()
        : flowConfig.html_template_document_id;
      const selectedHtmlTemplateProjectIdForValidation = typeof html_template_project_id === "string" && html_template_project_id.trim()
        ? html_template_project_id.trim()
        : flowConfig.html_template_project_id;
      const htmlTemplateForValidation = selectedHtmlTemplateIdForValidation && selectedHtmlTemplateProjectIdForValidation
        ? await loadHtmlTemplateDocument({
            db,
            userId,
            userEmail,
            projectId: selectedHtmlTemplateProjectIdForValidation,
            documentId: selectedHtmlTemplateIdForValidation,
          })
        : null;
      const orchestrationError = htmlTemplateForValidation ? validateHtmlTemplateOrchestrator(method, htmlTemplateForValidation.variables, htmlTemplateForValidation.zones) : null;
      if (orchestrationError) {
        return void res.status(422).json({
          detail: orchestrationError,
          pipelex: {
            ok: false,
            method,
            methodPath: "",
            stdout: "",
            stderr: "",
            error: orchestrationError,
          },
        });
      }
      const mapped = await validateMthdsBundle({ method });
      if (!mapped.ok) {
        return void res.status(422).json({
          detail: mapped.error ?? "Edited Pipelex bundle failed validation.",
          pipelex: mapped,
        });
      }
      const parsed = parseMthdsToFlowConfig(method);
      const selectedTemplateId = typeof docx_template_id === "string" && docx_template_id.trim()
        ? docx_template_id.trim()
        : flowConfig.docx_template_id;
      if (selectedTemplateId) parsed.docx_template_id = selectedTemplateId;
      const selectedHtmlTemplateId = typeof html_template_document_id === "string" && html_template_document_id.trim()
        ? html_template_document_id.trim()
        : flowConfig.html_template_document_id;
      if (selectedHtmlTemplateId) parsed.html_template_document_id = selectedHtmlTemplateId;
      const selectedHtmlTemplateProjectId = typeof html_template_project_id === "string" && html_template_project_id.trim()
        ? html_template_project_id.trim()
        : flowConfig.html_template_project_id;
      if (selectedHtmlTemplateProjectId) parsed.html_template_project_id = selectedHtmlTemplateProjectId;
      const nextZoneMapping = html_template_zone_mapping ?? flowConfig.html_template_zone_mapping;
      if (nextZoneMapping && Object.keys(nextZoneMapping).length) parsed.html_template_zone_mapping = nextZoneMapping;
      if (preview_only !== true) {
        await db
          .from("workflows")
          .update({ flow_config: parsed })
          .eq("id", workflowId)
          .eq("is_system", false);
      }
      return void res.json({
        flow_config: parsed,
        current_method: currentMethod,
        pipelex: mapped,
      });
    }

    const selectedModel = resolveModel(model, PIPELEX_GENERATE_DEFAULT_MODEL);
    const apiKeys = await getUserApiKeys(userId, db);
    if (!hasApiKeyForModel(selectedModel, apiKeys)) {
      return void res.status(400).json({
        detail: `Pipelex editor uses ${selectedModel}. Configure a ${providerNameForModel(selectedModel)} API key in Mike settings first.`,
      });
    }

    console.info("[workflows] pipelex_edit_requested", {
      workflow_id: workflowId,
      user_id: userId,
      model: selectedModel,
      instruction_length: instruction?.length ?? 0,
      preview_only: preview_only === true,
    });
    const allowedToolIds = normalizeAllowedCanvasTools(allowed_tools);
    const allowedToolsPrompt = canvasToolPromptSection(allowedToolIds);
    const docxTemplate = await loadDocxAnalysisTemplate(db, userId, docx_template_id ?? flowConfig.docx_template_id);
    const templatePrompt = docxTemplate ? templateInstructionForPipelex(docxTemplate) : "";
    const selectedHtmlTemplateId = html_template_document_id?.trim() || flowConfig.html_template_document_id;
    const htmlTemplate = selectedHtmlTemplateId && html_template_project_id?.trim()
      ? await loadHtmlTemplateDocument({
          db,
          userId,
          userEmail,
          projectId: html_template_project_id.trim(),
          documentId: selectedHtmlTemplateId,
        })
      : null;
    const htmlTemplatePrompt = htmlTemplate ? htmlTemplateInstructionForPipelex(htmlTemplate.variables, htmlTemplate.zones, html_template_zone_mapping ?? flowConfig.html_template_zone_mapping) : "";

    const systemPrompt = `You edit Pipelex MTHDS bundles for Mike Canvas.
Return only the complete updated raw .mthds/TOML bundle, no markdown and no JSON.

${allowedToolsPrompt}

${templatePrompt}

${htmlTemplatePrompt}

Constraints:
- Preserve domain = "mike_canvas" and the required concepts DocumentText, UserSelection, CanvasResult.
- Keep valid Pipelex syntax.
- Use PipeLLM, PipeSequence, PipeCondition, and PipeParallel only.
- Preserve each PipeLLM model when it already matches the model configured in the Canvas bubble. If adding a new PipeLLM, use model = "gpt-6.1-sol" by default unless the user explicitly requested another model. Do not downgrade HTML orchestrators to "$writing-factual-cheap".
- Keep stable ASCII pipe ids unless renaming is necessary.
- If adding independent analyses, prefer PipeParallel with add_each_output = true and branches = [...].
- Preserve useful existing prompts and only change what the instruction asks for.
- Do not add unavailable tool pipes or tools that are not allowed.
- Pipelex prompt sigil rule: when using @variable, put it alone on its own line. Never write inline text like "from @documents". Use $variable for inline sentence interpolation.
- If a DOCX analysis template is selected, preserve or add a final output pipe that returns only the JSON object required by the template.
- If an HTML template is selected, preserve or add two final PipeLLM pipes: "content_orchestrator" with description "Structurer le fond", then "template_orchestrator" with description "Adapter au template HTML". content_orchestrator must consume useful previous outputs and return rich template-independent content JSON; template_orchestrator must consume that JSON and return the strict final JSON object for the generic template variables.
- The output must be a full bundle, not a patch.`;

    const userPrompt = `Current MTHDS bundle:

${currentMethod}

Modification instruction:
${instruction?.trim() ?? ""}

${allowedToolsPrompt}

${templatePrompt}

${htmlTemplatePrompt}`;

    const raw = await completeText({
      model: selectedModel,
      systemPrompt,
      user: userPrompt,
      maxTokens: 9000,
      apiKeys,
    });
    const method = preserveExistingPipeLlmModels(currentMethod, extractMthdsBundle(raw));
    const orchestrationError = htmlTemplate ? validateHtmlTemplateOrchestrator(method, htmlTemplate.variables, htmlTemplate.zones) : null;
    if (orchestrationError) {
      return void res.status(422).json({
        detail: orchestrationError,
        pipelex: {
          ok: false,
          method,
          methodPath: "",
          stdout: "",
          stderr: "",
          error: orchestrationError,
        },
      });
    }
    const mapped = await validateMthdsBundle({ method });
    if (!mapped.ok) {
      return void res.status(422).json({
        detail: mapped.error ?? "Edited Pipelex bundle failed validation.",
        pipelex: mapped,
      });
    }
    const parsed = parseMthdsToFlowConfig(method);
    if (docxTemplate) parsed.docx_template_id = docxTemplate.id;
    if (htmlTemplate) {
      parsed.html_template_document_id = htmlTemplate.id;
      parsed.html_template_project_id = html_template_project_id?.trim() || flowConfig.html_template_project_id;
      const nextZoneMapping = html_template_zone_mapping ?? flowConfig.html_template_zone_mapping;
      if (nextZoneMapping && Object.keys(nextZoneMapping).length) parsed.html_template_zone_mapping = nextZoneMapping;
    }
    if (preview_only !== true) {
      await db
        .from("workflows")
        .update({ flow_config: parsed })
        .eq("id", workflowId)
        .eq("is_system", false);
    }

    res.json({
      flow_config: parsed,
      current_method: currentMethod,
      pipelex: mapped,
    });
  } catch (error) {
    console.error("[workflows] pipelex_edit_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/:workflowId/html-zone-mapping-auto
workflowsRouter.post("/:workflowId/html-zone-mapping-auto", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const {
      flow_config,
      html_template_document_id,
      html_template_project_id,
      current_mapping,
      canvas_prompt,
    } = req.body as {
      flow_config?: unknown;
      html_template_document_id?: string;
      html_template_project_id?: string;
      current_mapping?: HtmlTemplateZoneMapping;
      canvas_prompt?: string;
    };

    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access || !access.allowEdit) {
      return void res.status(404).json({ detail: "Workflow not found or not editable" });
    }
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const flowConfig = (flow_config ?? access.workflow.flow_config) as {
      version: 1;
      steps: never[];
      html_template_document_id?: string;
      html_template_project_id?: string;
      html_template_zone_mapping?: HtmlTemplateZoneMapping;
    };
    if (!isFlowConfigLike(flowConfig)) return void res.status(400).json({ detail: "Valid flow_config is required" });

    const documentId = html_template_document_id?.trim() || flowConfig.html_template_document_id?.trim();
    const projectId = html_template_project_id?.trim() || flowConfig.html_template_project_id?.trim();
    if (!documentId || !projectId) {
      return void res.status(400).json({ detail: "HTML template project and document are required." });
    }

    const htmlTemplate = await loadHtmlTemplateDocument({
      db,
      userId,
      userEmail,
      projectId,
      documentId,
    });
    if (!htmlTemplate.zones.length) {
      return void res.status(400).json({ detail: "This HTML template has no neutral Canvas zones." });
    }

    const apiKeys = await getUserApiKeys(userId, db);
    const openaiApiKey = apiKeys.openai?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
    if (!openaiApiKey) return void res.status(400).json({ detail: "Configure an OpenAI API key first." });

    const screenshot = await htmlToPngBuffer(htmlTemplatePreviewWithZones(htmlTemplate.html), { width: 1200, height: 1600 });
    const imageDataUrl = `data:image/png;base64,${screenshot.toString("base64")}`;
    const model = "gpt-6-luna";
    const currentMapping = current_mapping ?? flowConfig.html_template_zone_mapping ?? {};
    const workflowContext = [
      typeof canvas_prompt === "string" && canvas_prompt.trim()
        ? `USER CANVAS REQUEST:\n${canvas_prompt.trim()}`
        : "",
      compactWorkflowContextForHtmlMapping(
      flowConfig,
      typeof access.workflow.title === "string" ? access.workflow.title : "Mike Canvas",
      ),
    ].filter(Boolean).join("\n\n====\n\n");
    const workflowAngles = detectWorkflowAnglesForHtmlMapping(workflowContext);

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openaiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        instructions: `You auto-map visual HTML template zones for a legal/work document Canvas.
Return only strict JSON, no markdown.

Output schema:
{
  "mapping": {
    "zone_1": { "role": "title|subtitle|executive_summary|facts|analysis|risks|clauses|questions|recommendations|conclusion|free", "format": "text|html|table|list|title|aside|footer", "instruction": "short French instruction", "disabled": false }
  },
  "notes": "short French summary"
}

Rules:
- Use the screenshot first: green labels show the exact zone ids and visual placement.
- The visible template text is often placeholder/lorem. Do NOT trust generic words like "Section", "Insert section", "Lorem", "Example", "Title" as the final semantic meaning.
- Use the workflow/MTHDS context to understand what the generated output is supposed to contain.
- If workflow_context contains explicit angles/personas (for example avocat, froussard, stratege), the mapping MUST preserve those angles in zone instructions when the template has comparable visual areas.
- For comparable repeated zones/columns/sections, do not assign both to generic "analysis". Split them by workflow intent: e.g. one zone instruction "Analyse de l'avocat" and another "Analyse du froussard".
- If there are more workflow angles than visible areas, combine them only when necessary and state that in instruction.
- Use zone metadata only as secondary help.
- Do not invent zone ids.
- Keep disabled=false unless the zone is clearly decorative, duplicated, or not useful for generated content.
- Choose format from the visual nature of the zone: table for tables, title for headings, footer for footers, aside for callouts, html for long body blocks.
- Role is semantic intent; format is rendering shape.
- Instructions must be short, concrete, in French, and useful for a template_orchestrator.`,
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: JSON.stringify({
                  template_filename: htmlTemplate.filename,
                  zones: htmlTemplate.zones,
                  current_mapping: currentMapping,
                  workflow_context: workflowContext,
                  detected_workflow_angles: workflowAngles,
                  available_roles: Array.from(HTML_ZONE_ROLE_VALUES),
                  available_formats: Array.from(HTML_ZONE_FORMAT_VALUES),
                  task: "Propose the best role/format/instruction mapping for each visible zone. If detected_workflow_angles is not empty, at least one instruction should explicitly mention each detected angle when the visual template has enough content zones.",
                }),
              },
              { type: "input_image", image_url: imageDataUrl },
            ],
          },
        ],
        max_output_tokens: 2500,
      }),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`OpenAI visual mapping failed (${response.status}): ${text || response.statusText}`);
    }
    const json = await response.json();
    const outputText = extractResponseText(json);
    const parsed = extractJsonObjectFromText(outputText);
    const mapping = reinforceAngleMapping(
      htmlTemplate.zones,
      normalizeHtmlZoneAutoMapping(parsed, htmlTemplate.zones, currentMapping),
      workflowAngles,
    );
    const notes = parsed && typeof parsed === "object" && typeof (parsed as { notes?: unknown }).notes === "string"
      ? (parsed as { notes: string }).notes
      : "";

    res.json({
      model,
      mapping,
      notes,
      zones: htmlTemplate.zones,
      screenshot_data_url: imageDataUrl,
    });
  } catch (error) {
    console.error("[workflows] html_zone_mapping_auto_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/:workflowId/pipelex-model-audit
workflowsRouter.post("/:workflowId/pipelex-model-audit", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const { flow_config, model } = req.body as { flow_config?: unknown; model?: string };

    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access || !access.allowEdit) {
      return void res.status(404).json({ detail: "Workflow not found or not editable" });
    }
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const flowConfig = (flow_config ?? access.workflow.flow_config) as { version: 1; steps: never[]; pipelex_mthds?: string };
    if (!isFlowConfigLike(flowConfig)) return void res.status(400).json({ detail: "Valid flow_config is required" });
    const method = flowConfig.pipelex_mthds?.trim() || flowConfigWithStoredMthds(flowConfig, typeof access.workflow.title === "string" ? access.workflow.title : "Mike Canvas").pipelex_mthds;
    if (!method?.trim()) return void res.status(400).json({ detail: "No MTHDS bundle found for this Canvas." });

    const blocks = extractPipeLlmModelBlocks(method);
    if (!blocks.length) return void res.status(400).json({ detail: "No PipeLLM block found in this Canvas." });

    const heuristicItems = blocks.map(heuristicModelSuggestion);
    let items = heuristicItems;
    let source: "api" | "heuristic" = "heuristic";
    let audit_model = resolveModel(model, PIPELEX_MODEL_AUDIT_DEFAULT_MODEL);
    const apiKeys = await getUserApiKeys(userId, db);

    if (hasApiKeyForModel(audit_model, apiKeys)) {
      try {
        const raw = await completeText({
          model: audit_model,
          apiKeys,
          maxTokens: 3500,
          systemPrompt: `You audit Pipelex/MTHDS PipeLLM model choices for cost and latency.
Return only strict JSON with { "items": [...] }.

Available models:
- gpt-6-astra: highest capability, reserve for tasks that genuinely need it.
- gpt-6.1-sol: balanced choice for substantive legal reasoning.
- gpt-6.1-terra: lower-cost/faster choice for synthesis and orchestration.
- gpt-6-luna: low-cost choice for extraction, formatting, and template mapping.

Audit principle:
- Keep high-stakes legal reasoning on gpt-6.1-sol or gpt-6-astra unless the block is only extraction or formatting.
- Downgrade extraction/condensation/template mapping when quality risk is acceptable.
- Do not suggest unsupported model names. Use only gpt-6-astra, gpt-6.1-sol, gpt-6.1-terra, or gpt-6-luna.
- risk_level must be low, medium, or high.
- apply should be true only when the downgrade is reasonably safe.`,
          user: JSON.stringify({
            pipes: blocks,
            heuristic: heuristicItems,
            expected_item_shape: {
              pipe_id: "string",
              suggested_model: "gpt-6-astra | gpt-6.1-sol | gpt-6.1-terra | gpt-6-luna",
              risk_level: "low | medium | high",
              reason: "short French explanation",
              apply: true,
            },
          }),
        });
        items = normalizeAuditItems(extractJsonObjectFromText(raw), heuristicItems);
        source = "api";
      } catch (error) {
        console.warn("[workflows] pipelex_model_audit_api_failed", {
          workflow_id: workflowId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } else {
      audit_model = "";
    }

    const changed = items.filter((item) => item.suggested_model !== item.current_model);
    res.json({
      source,
      audit_model,
      method,
      items,
      summary: {
        total_pipes: items.length,
        proposed_changes: changed.length,
        auto_apply_changes: items.filter((item) => item.apply && item.suggested_model !== item.current_model).length,
        current_models: Array.from(new Set(items.map((item) => item.current_model))),
        suggested_models: Array.from(new Set(items.map((item) => item.suggested_model))),
      },
    });
  } catch (error) {
    console.error("[workflows] pipelex_model_audit_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/:workflowId/pipelex-model-apply
workflowsRouter.post("/:workflowId/pipelex-model-apply", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const { flow_config, changes } = req.body as {
      flow_config?: unknown;
      changes?: { pipe_id?: string; model?: string }[];
    };
    if (!Array.isArray(changes) || !changes.length) {
      return void res.status(400).json({ detail: "changes are required" });
    }

    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access || !access.allowEdit) {
      return void res.status(404).json({ detail: "Workflow not found or not editable" });
    }
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const flowConfig = (flow_config ?? access.workflow.flow_config) as {
      version: 1;
      steps: never[];
      pipelex_mthds?: string;
      docx_template_id?: string;
      html_template_document_id?: string;
      html_template_project_id?: string;
      html_template_zone_mapping?: HtmlTemplateZoneMapping;
    };
    if (!isFlowConfigLike(flowConfig)) return void res.status(400).json({ detail: "Valid flow_config is required" });
    const currentMethod = flowConfig.pipelex_mthds?.trim() || flowConfigWithStoredMthds(flowConfig, typeof access.workflow.title === "string" ? access.workflow.title : "Mike Canvas").pipelex_mthds;
    if (!currentMethod?.trim()) return void res.status(400).json({ detail: "No MTHDS bundle found for this Canvas." });

    const method = replacePipeLlmModels(
      currentMethod,
      changes
        .filter((change): change is { pipe_id: string; model: string } => !!change.pipe_id?.trim() && !!change.model?.trim())
        .map((change) => ({ pipe_id: change.pipe_id.trim(), model: change.model.trim() })),
    );

    const selectedHtmlTemplateId = flowConfig.html_template_document_id;
    const selectedHtmlTemplateProjectId = flowConfig.html_template_project_id;
    const htmlTemplateForValidation = selectedHtmlTemplateId && selectedHtmlTemplateProjectId
      ? await loadHtmlTemplateDocument({
          db,
          userId,
          userEmail,
          projectId: selectedHtmlTemplateProjectId,
          documentId: selectedHtmlTemplateId,
        })
      : null;
    const orchestrationError = htmlTemplateForValidation ? validateHtmlTemplateOrchestrator(method, htmlTemplateForValidation.variables, htmlTemplateForValidation.zones) : null;
    if (orchestrationError) {
      return void res.status(422).json({
        detail: orchestrationError,
        pipelex: {
          ok: false,
          method,
          methodPath: "",
          stdout: "",
          stderr: "",
          error: orchestrationError,
        },
      });
    }

    const mapped = await validateMthdsBundle({ method });
    if (!mapped.ok) {
      return void res.status(422).json({
        detail: mapped.error ?? "Updated Pipelex bundle failed validation.",
        pipelex: mapped,
      });
    }

    const parsed = parseMthdsToFlowConfig(method);
    if (flowConfig.docx_template_id) parsed.docx_template_id = flowConfig.docx_template_id;
    if (flowConfig.html_template_document_id) parsed.html_template_document_id = flowConfig.html_template_document_id;
    if (flowConfig.html_template_project_id) parsed.html_template_project_id = flowConfig.html_template_project_id;
    if (flowConfig.html_template_zone_mapping && Object.keys(flowConfig.html_template_zone_mapping).length) {
      parsed.html_template_zone_mapping = flowConfig.html_template_zone_mapping;
    }

    await db
      .from("workflows")
      .update({ flow_config: parsed })
      .eq("id", workflowId)
      .eq("is_system", false);

    res.json({
      flow_config: parsed,
      pipelex: mapped,
    });
  } catch (error) {
    console.error("[workflows] pipelex_model_apply_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/html-to-pdf
workflowsRouter.post("/html-to-pdf", requireAuth, async (req, res) => {
  try {
    const { html, filename } = req.body as { html?: unknown; filename?: unknown };
    if (typeof html !== "string" || !html.trim()) {
      return void res.status(400).json({ detail: "html is required" });
    }
    const pdf = await htmlToPdfBuffer(html);
    const rawName = typeof filename === "string" && filename.trim() ? filename.trim() : "rendu-canvas.pdf";
    const pdfName = rawName.toLowerCase().endsWith(".pdf") ? rawName : rawName.replace(/\.html?$/i, "") + ".pdf";
    res.json({
      filename: pdfName,
      mime_type: "application/pdf",
      base64: pdf.toString("base64"),
      bytes: pdf.byteLength,
    });
  } catch (error) {
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// GET /workflows/hidden
workflowsRouter.get("/hidden", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const db = createServerSupabase();
  const { data, error } = await db
    .from("hidden_workflows")
    .select("workflow_id")
    .eq("user_id", userId);
  if (error) return void res.status(500).json({ detail: error.message });
  res.json((data ?? []).map((r) => r.workflow_id));
});

// POST /workflows/hidden
workflowsRouter.post("/hidden", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflow_id } = req.body as { workflow_id: string };
  if (!workflow_id?.trim())
    return void res.status(400).json({ detail: "workflow_id is required" });
  const db = createServerSupabase();
  const { error } = await db
    .from("hidden_workflows")
    .upsert({ user_id: userId, workflow_id }, { onConflict: "user_id,workflow_id" });
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(204).send();
});

// DELETE /workflows/hidden/:workflowId
workflowsRouter.delete("/hidden/:workflowId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const db = createServerSupabase();
  const { error } = await db
    .from("hidden_workflows")
    .delete()
    .eq("user_id", userId)
    .eq("workflow_id", workflowId);
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(204).send();
});

// GET /workflows/:workflowId
workflowsRouter.get("/:workflowId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { workflowId } = req.params;
  const db = createServerSupabase();
  const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
  if (!access)
    return void res.status(404).json({ detail: "Workflow not found" });
  res.json(
    withWorkflowAccess(access.workflow, {
      allowEdit: access.allowEdit,
      isOwner: access.isOwner,
    }),
  );
});

// GET /workflows/:workflowId/shares
workflowsRouter.get("/:workflowId/shares", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const db = createServerSupabase();

  const { data: wf } = await db
    .from("workflows")
    .select("id")
    .eq("id", workflowId)
    .eq("user_id", userId)
    .eq("is_system", false)
    .single();
  if (!wf) return void res.status(404).json({ detail: "Workflow not found or not editable" });

  const { data: shares, error } = await db
    .from("workflow_shares")
    .select("id, shared_with_email, allow_edit, created_at")
    .eq("workflow_id", workflowId)
    .order("created_at", { ascending: true });
  if (error) return void res.status(500).json({ detail: error.message });

  res.json(shares ?? []);
});

// DELETE /workflows/:workflowId/shares/:shareId
workflowsRouter.delete("/:workflowId/shares/:shareId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId, shareId } = req.params;
  const db = createServerSupabase();

  const { data: wf } = await db
    .from("workflows")
    .select("id")
    .eq("id", workflowId)
    .eq("user_id", userId)
    .single();
  if (!wf) return void res.status(404).json({ detail: "Workflow not found" });

  await db.from("workflow_shares").delete().eq("id", shareId).eq("workflow_id", workflowId);
  res.status(204).send();
});

// POST /workflows/:workflowId/share
workflowsRouter.post("/:workflowId/share", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const { emails, allow_edit } = req.body as { emails: string[]; allow_edit: boolean };

  if (!emails?.length) return void res.status(400).json({ detail: "emails is required" });

  const db = createServerSupabase();
  // Verify ownership
  const { data: wf } = await db
    .from("workflows")
    .select("id")
    .eq("id", workflowId)
    .eq("user_id", userId)
    .eq("is_system", false)
    .single();
  if (!wf) return void res.status(404).json({ detail: "Workflow not found or not editable" });

  const rows = emails.map((email: string) => ({
    workflow_id: workflowId,
    shared_by_user_id: userId,
    shared_with_email: email.trim().toLowerCase(),
    allow_edit: allow_edit ?? false,
  }));
  // Upsert on (workflow_id, shared_with_email) so re-sharing to the same
  // person updates the existing row instead of stacking duplicates.
  const { error } = await db
    .from("workflow_shares")
    .upsert(rows, { onConflict: "workflow_id,shared_with_email" });
  if (error) return void res.status(500).json({ detail: error.message });

  res.status(204).send();
});
