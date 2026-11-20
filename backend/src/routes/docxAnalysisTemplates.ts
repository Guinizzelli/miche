import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { createServerSupabase } from "../lib/supabase";
import { completeText, providerForModel, resolveModel } from "../lib/llm";
import { getUserApiKeys } from "../lib/userSettings";
import {
  SYSTEM_DOCX_ANALYSIS_TEMPLATES,
  normalizeDocxAnalysisTemplate,
  renderAnalysisTemplateSections,
  type DocxAnalysisTemplate,
} from "../lib/docxAnalysisTemplates";

export const docxAnalysisTemplatesRouter = Router();

const TEMPLATE_DEFAULT_MODEL = "gpt-6.1-sol";

function hasApiKeyForModel(model: string, apiKeys: Awaited<ReturnType<typeof getUserApiKeys>>): boolean {
  const provider = providerForModel(model);
  if (provider === "claude") return !!apiKeys.claude?.trim();
  if (provider === "gemini") return !!apiKeys.gemini?.trim();
  if (provider === "openai") return !!apiKeys.openai?.trim();
  if (provider === "minimax") return !!apiKeys.minimax?.trim();
  return !!apiKeys.deepseek?.trim();
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const direct = tryParse(trimmed);
  if (direct) return direct;
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const sliced = tryParse(trimmed.slice(start, end + 1));
    if (sliced) return sliced;
  }
  throw new Error("The model did not return a valid JSON template.");
}

function tryParse(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function templateGenerationSystemPrompt() {
  return `You generate reusable DOCX analysis templates for Michelle.
Return only JSON. No markdown.
The template is not a DOCX file. It is:
- a JSON schema expected from a Pipelex Canvas final pipe;
- a template_mthds string describing the template pipe's transformation intent;
- a render_config consumed by SafeDOCX.

Required JSON shape:
{
  "title": "short template name",
  "description": "one sentence",
  "kind": "snake_case_kind",
  "schema_json": { "...": "..." },
  "template_mthds": "raw MTHDS-like text describing the template pipe",
  "render_config": {
    "title_field": "title",
    "sections": [
      { "heading": "Heading", "kind": "text|list|table|verdict", "field": "field_name", "level": 1, "columns": [{ "key": "risk", "label": "Risque" }] }
    ]
  }
}

Rules:
- Prefer French labels if the request is French.
- Keep the schema practical and stable.
- Use table sections for risks/actions.
- The final Canvas output will be JSON, not markdown.`;
}

async function loadUserTemplate(id: string, userId: string) {
  const db = createServerSupabase();
  const { data, error } = await db
    .from("docx_analysis_templates")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  return normalizeDocxAnalysisTemplate(data);
}

async function loadTemplate(id: string, userId: string): Promise<DocxAnalysisTemplate | null> {
  const system = SYSTEM_DOCX_ANALYSIS_TEMPLATES.find((template) => template.id === id);
  if (system) return system;
  return loadUserTemplate(id, userId);
}

docxAnalysisTemplatesRouter.get("/", requireAuth, async (_req, res) => {
  const userId = res.locals.userId as string;
  const db = createServerSupabase();
  const { data, error } = await db
    .from("docx_analysis_templates")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  const custom = error ? [] : (data ?? []).map(normalizeDocxAnalysisTemplate).filter(Boolean);
  res.json([...SYSTEM_DOCX_ANALYSIS_TEMPLATES, ...custom]);
});

docxAnalysisTemplatesRouter.post("/generate", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const { prompt, model } = req.body as { prompt?: string; model?: string };
    if (!prompt?.trim()) return void res.status(400).json({ detail: "prompt is required" });
    const selectedModel = resolveModel(model, TEMPLATE_DEFAULT_MODEL);
    const apiKeys = await getUserApiKeys(userId, createServerSupabase());
    if (!hasApiKeyForModel(selectedModel, apiKeys)) {
      return void res.status(400).json({ detail: `Configure an API key for ${selectedModel} first.` });
    }
    const raw = await completeText({
      model: selectedModel,
      systemPrompt: templateGenerationSystemPrompt(),
      user: `Template request:\n${prompt.trim()}`,
      maxTokens: 3000,
      apiKeys,
    });
    const template = normalizeDocxAnalysisTemplate({
      id: "draft",
      is_system: false,
      ...extractJsonObject(raw),
    });
    if (!template) throw new Error("Generated template was invalid.");
    res.json(template);
  } catch (error) {
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

docxAnalysisTemplatesRouter.post("/:templateId/iterate", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const { templateId } = req.params;
    const { instruction, template, model } = req.body as {
      instruction?: string;
      template?: unknown;
      model?: string;
    };
    if (!instruction?.trim()) return void res.status(400).json({ detail: "instruction is required" });
    const current = normalizeDocxAnalysisTemplate(template) ?? (await loadTemplate(templateId, userId));
    if (!current) return void res.status(404).json({ detail: "Template not found" });
    const selectedModel = resolveModel(model, TEMPLATE_DEFAULT_MODEL);
    const apiKeys = await getUserApiKeys(userId, createServerSupabase());
    if (!hasApiKeyForModel(selectedModel, apiKeys)) {
      return void res.status(400).json({ detail: `Configure an API key for ${selectedModel} first.` });
    }
    const raw = await completeText({
      model: selectedModel,
      systemPrompt: templateGenerationSystemPrompt(),
      user: `Current template JSON:\n${JSON.stringify(current, null, 2)}\n\nIteration instruction:\n${instruction.trim()}`,
      maxTokens: 3500,
      apiKeys,
    });
    const next = normalizeDocxAnalysisTemplate({
      id: current.id,
      is_system: false,
      ...extractJsonObject(raw),
    });
    if (!next) throw new Error("Iterated template was invalid.");
    res.json(next);
  } catch (error) {
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

docxAnalysisTemplatesRouter.post("/:templateId/preview", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { templateId } = req.params;
  const { template, sample_data } = req.body as { template?: unknown; sample_data?: unknown };
  const current = normalizeDocxAnalysisTemplate(template) ?? (await loadTemplate(templateId, userId));
  if (!current) return void res.status(404).json({ detail: "Template not found" });
  const sample =
    sample_data && typeof sample_data === "object"
      ? (sample_data as Record<string, unknown>)
      : {
          title: current.title,
          verdict: "Renégocier avant signature",
          executive_summary: "Exemple de synthèse générée pour prévisualiser le rendu du template.",
          key_facts: ["Parties identifiées", "Objet du contrat à clarifier"],
          risks: [
            {
              risk: "Clause imprécise",
              severity: "Élevée",
              probability: "Moyenne",
              source: "Article 4",
              recommendation: "Clarifier la rédaction",
            },
          ],
          clauses_to_negotiate: ["Responsabilité", "Résiliation"],
          questions: ["Quelles informations seront échangées ?"],
          conclusion: "Ce template produit une note exploitable et structurée.",
        };
  res.json({ sections: renderAnalysisTemplateSections(current, sample) });
});

docxAnalysisTemplatesRouter.post("/:templateId/save", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const current = normalizeDocxAnalysisTemplate(req.body?.template ?? req.body);
  if (!current) return void res.status(400).json({ detail: "Valid template is required" });
  const db = createServerSupabase();
  const insert = current.id === "draft" || current.is_system;
  const payload = {
    user_id: userId,
    title: current.title,
    description: current.description,
    kind: current.kind,
    schema_json: current.schema_json,
    template_mthds: current.template_mthds,
    render_config: current.render_config,
    is_system: false,
    updated_at: new Date().toISOString(),
  };
  const query = insert
    ? db.from("docx_analysis_templates").insert(payload)
    : db.from("docx_analysis_templates").update(payload).eq("id", current.id).eq("user_id", userId);
  const { data, error } = await query.select("*").single();
  if (error || !data) return void res.status(500).json({ detail: error?.message ?? "Failed to save template" });
  res.json(normalizeDocxAnalysisTemplate(data));
});
