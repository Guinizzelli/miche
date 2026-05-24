import { type GeneratedSection } from "./docxGeneration";
import { createServerSupabase } from "./supabase";

type Db = ReturnType<typeof createServerSupabase>;

export type DocxAnalysisTemplate = {
  id: string;
  user_id?: string | null;
  title: string;
  description: string;
  kind: string;
  schema_json: Record<string, unknown>;
  template_mthds: string;
  render_config: DocxAnalysisRenderConfig;
  is_system: boolean;
  created_at?: string;
  updated_at?: string;
};

export type DocxAnalysisRenderConfig = {
  title_field?: string;
  sections?: DocxAnalysisRenderSection[];
};

type DocxAnalysisRenderSection = {
  heading: string;
  kind: "text" | "list" | "table" | "verdict";
  field: string;
  level?: number;
  columns?: { key: string; label: string }[];
};

const LEGAL_ANALYSIS_SCHEMA = {
  title: "string",
  verdict: "string",
  executive_summary: "string | string[]",
  key_facts: "string[]",
  risks: [
    {
      risk: "string",
      severity: "string",
      probability: "string",
      source: "string",
      recommendation: "string",
    },
  ],
  clauses_to_negotiate: "string[]",
  questions: "string[]",
  conclusion: "string",
};

const BASE_NOTE_RENDER: DocxAnalysisRenderConfig = {
  title_field: "title",
  sections: [
    { heading: "Synthèse exécutive", kind: "text", field: "executive_summary", level: 1 },
    { heading: "Verdict", kind: "verdict", field: "verdict", level: 1 },
    { heading: "Points clés du contrat", kind: "list", field: "key_facts", level: 1 },
    {
      heading: "Risques prioritaires",
      kind: "table",
      field: "risks",
      level: 1,
      columns: [
        { key: "risk", label: "Risque" },
        { key: "severity", label: "Gravité" },
        { key: "probability", label: "Probabilité" },
        { key: "source", label: "Source" },
        { key: "recommendation", label: "Recommandation" },
      ],
    },
    { heading: "Clauses à renégocier", kind: "list", field: "clauses_to_negotiate", level: 1 },
    { heading: "Questions à clarifier", kind: "list", field: "questions", level: 1 },
    { heading: "Conclusion", kind: "text", field: "conclusion", level: 1 },
  ],
};

export const SYSTEM_DOCX_ANALYSIS_TEMPLATES: DocxAnalysisTemplate[] = [
  {
    id: "system-note-avocat",
    title: "Note avocat",
    description: "Note d'analyse contractuelle complète avec verdict, risques, clauses à négocier et questions.",
    kind: "contract_legal_note",
    schema_json: LEGAL_ANALYSIS_SCHEMA,
    template_mthds: `domain = "mike_docx_template"
description = "Structure une analyse juridique en JSON pour une note avocat DOCX."
main_pipe = "format_note_avocat"`,
    render_config: BASE_NOTE_RENDER,
    is_system: true,
  },
  {
    id: "system-synthese-client",
    title: "Synthèse client",
    description: "Synthèse courte orientée décision, avec verdict rapide et actions prioritaires.",
    kind: "client_summary",
    schema_json: LEGAL_ANALYSIS_SCHEMA,
    template_mthds: `domain = "mike_docx_template"
description = "Structure une synthèse client en JSON pour rendu DOCX."
main_pipe = "format_synthese_client"`,
    render_config: {
      title_field: "title",
      sections: [
        { heading: "Résumé dirigeant", kind: "text", field: "executive_summary", level: 1 },
        { heading: "Verdict rapide", kind: "verdict", field: "verdict", level: 1 },
        {
          heading: "Actions prioritaires",
          kind: "table",
          field: "risks",
          level: 1,
          columns: [
            { key: "risk", label: "Sujet" },
            { key: "severity", label: "Priorité" },
            { key: "recommendation", label: "Action" },
          ],
        },
        { heading: "Questions à poser", kind: "list", field: "questions", level: 1 },
        { heading: "Conclusion", kind: "text", field: "conclusion", level: 1 },
      ],
    },
    is_system: true,
  },
  {
    id: "system-tableau-risques",
    title: "Tableau risques",
    description: "Document centré sur le tableau des risques et les recommandations associées.",
    kind: "risk_table",
    schema_json: LEGAL_ANALYSIS_SCHEMA,
    template_mthds: `domain = "mike_docx_template"
description = "Structure une revue de risques en JSON pour rendu DOCX."
main_pipe = "format_tableau_risques"`,
    render_config: {
      title_field: "title",
      sections: [
        { heading: "Verdict", kind: "verdict", field: "verdict", level: 1 },
        {
          heading: "Matrice des risques",
          kind: "table",
          field: "risks",
          level: 1,
          columns: [
            { key: "risk", label: "Risque" },
            { key: "severity", label: "Gravité" },
            { key: "probability", label: "Probabilité" },
            { key: "source", label: "Clause / source" },
            { key: "recommendation", label: "Action recommandée" },
          ],
        },
        { heading: "Clauses à traiter", kind: "list", field: "clauses_to_negotiate", level: 1 },
        { heading: "Synthèse", kind: "text", field: "conclusion", level: 1 },
      ],
    },
    is_system: true,
  },
];

export function findSystemDocxAnalysisTemplate(id: string): DocxAnalysisTemplate | null {
  return SYSTEM_DOCX_ANALYSIS_TEMPLATES.find((template) => template.id === id) ?? null;
}

export async function loadDocxAnalysisTemplate(
  db: Db,
  userId: string,
  templateId?: string | null,
): Promise<DocxAnalysisTemplate | null> {
  if (!templateId?.trim()) return null;
  const system = findSystemDocxAnalysisTemplate(templateId.trim());
  if (system) return system;
  const { data, error } = await db
    .from("docx_analysis_templates")
    .select("*")
    .eq("id", templateId.trim())
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return normalizeDocxAnalysisTemplate(data);
}

export function normalizeDocxAnalysisTemplate(raw: unknown): DocxAnalysisTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const title = typeof value.title === "string" ? value.title.trim() : "";
  if (!title) return null;
  return {
    id: typeof value.id === "string" && value.id.trim() ? value.id : "draft",
    user_id: typeof value.user_id === "string" ? value.user_id : null,
    title,
    description: typeof value.description === "string" ? value.description.trim() : "",
    kind: typeof value.kind === "string" && value.kind.trim() ? value.kind.trim() : "custom_analysis",
    schema_json:
      value.schema_json && typeof value.schema_json === "object"
        ? (value.schema_json as Record<string, unknown>)
        : LEGAL_ANALYSIS_SCHEMA,
    template_mthds:
      typeof value.template_mthds === "string" && value.template_mthds.trim()
        ? value.template_mthds.trim()
        : "",
    render_config:
      value.render_config && typeof value.render_config === "object"
        ? normalizeRenderConfig(value.render_config)
        : BASE_NOTE_RENDER,
    is_system: value.is_system === true,
    created_at: typeof value.created_at === "string" ? value.created_at : undefined,
    updated_at: typeof value.updated_at === "string" ? value.updated_at : undefined,
  };
}

function normalizeRenderConfig(raw: unknown): DocxAnalysisRenderConfig {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sectionsRaw = Array.isArray(value.sections) ? value.sections : BASE_NOTE_RENDER.sections ?? [];
  const sections = sectionsRaw
    .map((section): DocxAnalysisRenderSection | null => {
      if (!section || typeof section !== "object") return null;
      const s = section as Record<string, unknown>;
      const kind = s.kind;
      if (kind !== "text" && kind !== "list" && kind !== "table" && kind !== "verdict") return null;
      const heading = typeof s.heading === "string" ? s.heading.trim() : "";
      const field = typeof s.field === "string" ? s.field.trim() : "";
      if (!heading || !field) return null;
      const columns = Array.isArray(s.columns)
        ? s.columns
            .map((column) => {
              if (!column || typeof column !== "object") return null;
              const c = column as Record<string, unknown>;
              const key = typeof c.key === "string" ? c.key.trim() : "";
              const label = typeof c.label === "string" ? c.label.trim() : "";
              return key && label ? { key, label } : null;
            })
            .filter((column): column is { key: string; label: string } => Boolean(column))
        : undefined;
      return {
        heading,
        field,
        kind,
        level: typeof s.level === "number" && Number.isFinite(s.level) ? s.level : 1,
        columns,
      };
    })
    .filter((section): section is DocxAnalysisRenderSection => Boolean(section));
  return {
    title_field: typeof value.title_field === "string" ? value.title_field : "title",
    sections: sections.length ? sections : BASE_NOTE_RENDER.sections,
  };
}

export function templateInstructionForPipelex(template: DocxAnalysisTemplate): string {
  return `DOCX analysis template selected: ${template.title}
Description: ${template.description}
The final Canvas output MUST be a single valid JSON object, no markdown fences and no prose around it.
The JSON MUST conform to this schema:
${JSON.stringify(template.schema_json, null, 2)}
The template pipe intent is:
${template.template_mthds}
Use the final pipe to prepare this structured JSON for SafeDOCX rendering.`;
}

function readPath(value: unknown, path: string): unknown {
  return path.split(".").reduce((current, part) => {
    if (!current || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[part];
  }, value);
}

function textFromValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(textFromValue).filter(Boolean).join("\n");
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value && typeof value === "object") return JSON.stringify(value);
  return "";
}

function listFromValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        const text = textFromValue(item);
        return text ? `- ${text}` : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return textFromValue(value);
}

export function parseTemplateJsonOutput(finalText: string): Record<string, unknown> | null {
  const trimmed = finalText.trim();
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const direct = tryJson(unfenced);
  if (direct) return direct;
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start >= 0 && end > start) return tryJson(unfenced.slice(start, end + 1));
  return null;
}

function tryJson(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function renderAnalysisTemplateSections(
  template: DocxAnalysisTemplate,
  data: Record<string, unknown>,
): GeneratedSection[] {
  const sections: GeneratedSection[] = [];
  for (const section of template.render_config.sections ?? []) {
    const raw = readPath(data, section.field);
    if (raw == null) continue;
    if (section.kind === "table") {
      const rowsRaw = Array.isArray(raw) ? raw : [];
      const columns = section.columns?.length
        ? section.columns
        : [{ key: "value", label: section.heading }];
      const rows = rowsRaw.map((row) =>
        columns.map((column) =>
          textFromValue(
            row && typeof row === "object"
              ? (row as Record<string, unknown>)[column.key]
              : row,
          ),
        ),
      );
      if (rows.length) {
        sections.push({
          heading: section.heading,
          level: section.level ?? 1,
          table: { headers: columns.map((column) => column.label), rows },
        });
      }
      continue;
    }
    const content =
      section.kind === "list" ? listFromValue(raw) : textFromValue(raw);
    if (content) {
      sections.push({
        heading: section.heading,
        level: section.level ?? 1,
        content,
      });
    }
  }
  return sections.length
    ? sections
    : [{ heading: "Analyse", level: 1, content: JSON.stringify(data, null, 2) }];
}

export function templateTitle(template: DocxAnalysisTemplate, data: Record<string, unknown>, fallback: string): string {
  const field = template.render_config.title_field ?? "title";
  const fromData = textFromValue(readPath(data, field));
  return fromData || fallback;
}
