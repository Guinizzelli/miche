export type DocxAnalysisTemplate = {
  id: string;
  user_id?: string | null;
  title: string;
  description: string;
  kind: string;
  schema_json: Record<string, unknown>;
  template_mthds: string;
  render_config: { title_field?: string; sections?: Array<{ heading: string; kind: "text" | "list" | "table" | "verdict"; field: string; level?: number; columns?: Array<{ key: string; label: string }> }> };
  is_system: boolean;
  created_at?: string;
  updated_at?: string;
};

const BASE_SCHEMA: Record<string, unknown> = {
  title: "string", verdict: "string", executive_summary: "string | string[]", key_facts: ["string"],
  risks: [{ risk: "string", severity: "string", probability: "string", source: "string", recommendation: "string" }],
  clauses_to_negotiate: ["string"], questions: ["string"], conclusion: "string",
};

function template(id: string, title: string, description: string, kind: string, sections: DocxAnalysisTemplate["render_config"]["sections"]): DocxAnalysisTemplate {
  return { id, title, description, kind, schema_json: BASE_SCHEMA,
    template_mthds: `domain = "mike_docx_template"\ndescription = "${description}"\nmain_pipe = "format_output"`,
    render_config: { title_field: "title", sections }, is_system: true };
}

export const SYSTEM_DOCX_ANALYSIS_TEMPLATES: DocxAnalysisTemplate[] = [
  template("system-note-avocat", "Note avocat", "Note contractuelle complète avec verdict, risques, clauses et questions.", "contract_legal_note", [
    { heading: "Synthèse exécutive", kind: "text", field: "executive_summary" },
    { heading: "Verdict", kind: "verdict", field: "verdict" },
    { heading: "Points clés du contrat", kind: "list", field: "key_facts" },
    { heading: "Risques prioritaires", kind: "table", field: "risks", columns: [{ key: "risk", label: "Risque" }, { key: "severity", label: "Gravité" }, { key: "probability", label: "Probabilité" }, { key: "source", label: "Source" }, { key: "recommendation", label: "Recommandation" }] },
    { heading: "Clauses à renégocier", kind: "list", field: "clauses_to_negotiate" },
    { heading: "Questions à clarifier", kind: "list", field: "questions" },
    { heading: "Conclusion", kind: "text", field: "conclusion" },
  ]),
  template("system-synthese-client", "Synthèse client", "Synthèse courte orientée décision et actions prioritaires.", "client_summary", [
    { heading: "Résumé dirigeant", kind: "text", field: "executive_summary" },
    { heading: "Verdict rapide", kind: "verdict", field: "verdict" },
    { heading: "Actions prioritaires", kind: "table", field: "risks", columns: [{ key: "risk", label: "Sujet" }, { key: "severity", label: "Priorité" }, { key: "recommendation", label: "Action" }] },
    { heading: "Questions à poser", kind: "list", field: "questions" },
    { heading: "Conclusion", kind: "text", field: "conclusion" },
  ]),
  template("system-tableau-risques", "Tableau risques", "Document centré sur la matrice des risques et les actions.", "risk_table", [
    { heading: "Verdict", kind: "verdict", field: "verdict" },
    { heading: "Matrice des risques", kind: "table", field: "risks", columns: [{ key: "risk", label: "Risque" }, { key: "severity", label: "Gravité" }, { key: "probability", label: "Probabilité" }, { key: "source", label: "Clause / source" }, { key: "recommendation", label: "Action recommandée" }] },
    { heading: "Clauses à traiter", kind: "list", field: "clauses_to_negotiate" },
    { heading: "Synthèse", kind: "text", field: "conclusion" },
  ]),
];

export async function loadDocxAnalysisTemplate(db: ReturnType<typeof createServerSupabase>, userId: string, id?: string | null): Promise<DocxAnalysisTemplate | null> {
  if (!id?.trim()) return null;
  const system = SYSTEM_DOCX_ANALYSIS_TEMPLATES.find((item) => item.id === id.trim());
  if (system) return system;
  const { data, error } = await db.from("docx_analysis_templates").select("*").eq("id", id.trim()).eq("user_id", userId).maybeSingle();
  return error || !data ? null : normalizeDocxAnalysisTemplate(data);
}

export function normalizeDocxAnalysisTemplate(raw: unknown): DocxAnalysisTemplate | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const title = typeof value.title === "string" ? value.title.trim() : "";
  if (!title) return null;
  const render = value.render_config && typeof value.render_config === "object" ? value.render_config as Record<string, unknown> : {};
  const rawSections = Array.isArray(render.sections) ? render.sections : [];
  const sections = rawSections.flatMap((rawSection) => {
    if (!rawSection || typeof rawSection !== "object") return [];
    const section = rawSection as Record<string, unknown>;
    if (typeof section.heading !== "string" || typeof section.field !== "string" || !["text", "list", "table", "verdict"].includes(String(section.kind))) return [];
    const columns = Array.isArray(section.columns) ? section.columns.flatMap((column) => {
      if (!column || typeof column !== "object") return [];
      const item = column as Record<string, unknown>;
      return typeof item.key === "string" && typeof item.label === "string" ? [{ key: item.key, label: item.label }] : [];
    }) : undefined;
    return [{ heading: section.heading, field: section.field, kind: section.kind as "text" | "list" | "table" | "verdict", level: typeof section.level === "number" ? section.level : 1, columns }];
  });
  return {
    id: typeof value.id === "string" ? value.id : "draft", user_id: typeof value.user_id === "string" ? value.user_id : null,
    title, description: typeof value.description === "string" ? value.description : "", kind: typeof value.kind === "string" ? value.kind : "custom_analysis",
    schema_json: value.schema_json && typeof value.schema_json === "object" && !Array.isArray(value.schema_json) ? value.schema_json as Record<string, unknown> : BASE_SCHEMA,
    template_mthds: typeof value.template_mthds === "string" ? value.template_mthds : "",
    render_config: { title_field: typeof render.title_field === "string" ? render.title_field : "title", sections: sections.length ? sections : SYSTEM_DOCX_ANALYSIS_TEMPLATES[0].render_config.sections },
    is_system: value.is_system === true, created_at: typeof value.created_at === "string" ? value.created_at : undefined, updated_at: typeof value.updated_at === "string" ? value.updated_at : undefined,
  };
}

export function templateInstructionForPipelex(value: DocxAnalysisTemplate): string {
  return `DOCX OUTPUT TEMPLATE: ${value.title}\n${value.description}\nThe final Pipelex output MUST be a single valid JSON object (no markdown). Match this schema:\n${JSON.stringify(value.schema_json, null, 2)}\nRendering intent:\n${value.template_mthds}`;
}

function readPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => current && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined, value);
}

function textValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join("\n");
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value && typeof value === "object") return JSON.stringify(value);
  return "";
}

export type GeneratedDocxSection = { heading: string; content?: string; level: number; table?: { headers: string[]; rows: string[][] } };

export function parseTemplateJsonOutput(text: string): Record<string, unknown> | null {
  const clean = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { const parsed: unknown = JSON.parse(clean); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null; } catch { return null; }
}

export function renderAnalysisTemplateSections(value: DocxAnalysisTemplate, data: Record<string, unknown>): GeneratedDocxSection[] {
  const result: GeneratedDocxSection[] = [];
  for (const section of value.render_config.sections ?? []) {
    const raw = readPath(data, section.field);
    if (raw == null) continue;
    if (section.kind === "table") {
      const columns = section.columns?.length ? section.columns : [{ key: "value", label: section.heading }];
      const rows = (Array.isArray(raw) ? raw : []).map((row) => columns.map((column) => textValue(row && typeof row === "object" ? (row as Record<string, unknown>)[column.key] : row)));
      if (rows.length) result.push({ heading: section.heading, level: section.level ?? 1, table: { headers: columns.map((column) => column.label), rows } });
    } else {
      const content = section.kind === "list" && Array.isArray(raw) ? raw.map((item) => `• ${textValue(item)}`).join("\n") : textValue(raw);
      if (content) result.push({ heading: section.heading, level: section.level ?? 1, content });
    }
  }
  return result.length ? result : [{ heading: "Analyse", level: 1, content: JSON.stringify(data, null, 2) }];
}

export function templateTitle(value: DocxAnalysisTemplate, data: Record<string, unknown>, fallback: string): string {
  return textValue(readPath(data, value.render_config.title_field ?? "title")) || fallback;
}
import type { createServerSupabase } from "../../lib/supabase";
