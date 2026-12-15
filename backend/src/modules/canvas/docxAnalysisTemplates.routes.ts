import { Router } from "express";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { createServerSupabase } from "../../lib/supabase";
import { completeText, resolveModel } from "../../lib/llm";
import { hasApiKeyForModel } from "../../lib/modelSelection";
import { getUserApiKeys } from "../../lib/providerCredentials";
import { normalizeDocxAnalysisTemplate, renderAnalysisTemplateSections, SYSTEM_DOCX_ANALYSIS_TEMPLATES, type DocxAnalysisTemplate } from "./docxAnalysisTemplates";

export const docxAnalysisTemplatesRouter = Router();
const DEFAULT_MODEL = "gpt-6.1-sol";
const generationPrompt = `You design reusable structured DOCX analysis templates for Mike Canvas. Return only strict JSON, no markdown, with: title, description, kind, schema_json, template_mthds, render_config. render_config has title_field and sections; each section has heading, kind (text|list|table|verdict), field, level, optional columns [{key,label}]. The final Pipelex output must be JSON, not markdown. Keep the schema practical and use the user's language.`;

function parseTemplate(raw: string): Record<string, unknown> {
  const clean = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    const value: unknown = JSON.parse(clean);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* recover an object embedded in short model preamble */ }
  const start = clean.indexOf("{");
  const end = clean.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { const value: unknown = JSON.parse(clean.slice(start, end + 1)); if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>; } catch { /* returned below */ }
  }
  throw new Error("Le modèle n’a pas renvoyé un template JSON valide.");
}

async function completionContext(userId: string, modelValue: unknown) {
  const model = resolveModel(typeof modelValue === "string" ? modelValue : null, DEFAULT_MODEL);
  const keys = await getUserApiKeys(userId, createServerSupabase());
  if (!hasApiKeyForModel(model, keys)) throw new Error(`Configure une clé API pour ${model} dans les réglages Mike.`);
  return { model, apiKeys: keys };
}

docxAnalysisTemplatesRouter.get("/", requireAuth, asyncRoute(async (_req, res) => {
  const userId = res.locals.userId as string;
  const { data, error } = await createServerSupabase().from("docx_analysis_templates").select("*").eq("user_id", userId).order("updated_at", { ascending: false });
  if (error) return void res.status(500).json({ detail: "Impossible de charger les templates DOCX." });
  res.json([...SYSTEM_DOCX_ANALYSIS_TEMPLATES, ...(data ?? []).map(normalizeDocxAnalysisTemplate).filter(Boolean)]);
}));

docxAnalysisTemplatesRouter.post("/generate", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt) return void res.status(400).json({ detail: "prompt is required" });
  if (prompt.length > 12_000) return void res.status(413).json({ detail: "La demande de template est trop longue." });
  const { model, apiKeys } = await completionContext(userId, req.body?.model);
  const raw = await completeText({ model, apiKeys, systemPrompt: generationPrompt, user: prompt, maxTokens: 3000 });
  const result = normalizeDocxAnalysisTemplate({ id: "draft", is_system: false, ...parseTemplate(raw) });
  if (!result) return void res.status(422).json({ detail: "Le template généré n’est pas valide." });
  res.json(result);
}));

docxAnalysisTemplatesRouter.post("/:templateId/iterate", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const instruction = typeof req.body?.instruction === "string" ? req.body.instruction.trim() : "";
  if (!instruction) return void res.status(400).json({ detail: "instruction is required" });
  const current = normalizeDocxAnalysisTemplate(req.body?.template) ?? await loadTemplate(req.params.templateId, userId);
  if (!current) return void res.status(404).json({ detail: "Template introuvable." });
  const { model, apiKeys } = await completionContext(userId, req.body?.model);
  const raw = await completeText({ model, apiKeys, systemPrompt: generationPrompt, user: `Template actuel :\n${JSON.stringify(current, null, 2)}\n\nModification demandée :\n${instruction}`, maxTokens: 3500 });
  const next = normalizeDocxAnalysisTemplate({ id: current.id, is_system: false, ...parseTemplate(raw) });
  if (!next) return void res.status(422).json({ detail: "Le template modifié n’est pas valide." });
  res.json(next);
}));

docxAnalysisTemplatesRouter.post("/:templateId/preview", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const template = normalizeDocxAnalysisTemplate(req.body?.template) ?? await loadTemplate(req.params.templateId, userId);
  if (!template) return void res.status(404).json({ detail: "Template introuvable." });
  const sample = req.body?.sample_data && typeof req.body.sample_data === "object" ? req.body.sample_data as Record<string, unknown> : {
    title: template.title, verdict: "À vérifier avant signature", executive_summary: "Exemple de synthèse pour prévisualiser le document.",
    key_facts: ["Parties identifiées", "Objet à confirmer"], risks: [{ risk: "Clause imprécise", severity: "Élevée", probability: "Moyenne", source: "Article 4", recommendation: "Clarifier la rédaction" }],
    clauses_to_negotiate: ["Responsabilité", "Résiliation"], questions: ["Quelles informations manquent ?"], conclusion: "Conclusion de prévisualisation.",
  };
  res.json({ sections: renderAnalysisTemplateSections(template, sample) });
}));

docxAnalysisTemplatesRouter.post("/:templateId/save", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const current = normalizeDocxAnalysisTemplate(req.body?.template ?? req.body);
  if (!current) return void res.status(400).json({ detail: "Valid template is required" });
  const db = createServerSupabase();
  const insert = current.id === "draft" || current.is_system;
  const payload = { user_id: userId, title: current.title, description: current.description, kind: current.kind, schema_json: current.schema_json, template_mthds: current.template_mthds, render_config: current.render_config, is_system: false, updated_at: new Date().toISOString() };
  const query = insert ? db.from("docx_analysis_templates").insert(payload) : db.from("docx_analysis_templates").update(payload).eq("id", current.id).eq("user_id", userId);
  const { data, error } = await query.select("*").single();
  if (error || !data) return void res.status(500).json({ detail: error?.message ?? "Failed to save template" });
  res.json(normalizeDocxAnalysisTemplate(data));
}));

async function loadTemplate(id: string, userId: string): Promise<DocxAnalysisTemplate | null> {
  const builtIn = SYSTEM_DOCX_ANALYSIS_TEMPLATES.find((item) => item.id === id);
  if (builtIn) return builtIn;
  const { data, error } = await createServerSupabase().from("docx_analysis_templates").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  return error || !data ? null : normalizeDocxAnalysisTemplate(data);
}

docxAnalysisTemplatesRouter.use(routerErrorHandler("[docx-analysis-templates]"));
