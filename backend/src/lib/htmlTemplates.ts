import crypto from "crypto";
import { checkProjectAccess } from "./access";
import { buildDownloadUrl } from "./downloadTokens";
import { loadActiveVersion } from "./documentVersions";
import { downloadFile, generatedDocKey, uploadFile } from "./storage";
import type { createServerSupabase } from "./supabase";

type Db = ReturnType<typeof createServerSupabase>;

export type HtmlTemplateVariables = {
  escaped: string[];
  raw: string[];
};

export type HtmlTemplateZone = {
  id: string;
  kind: "title" | "text" | "html" | "table" | "list" | "aside" | "footer";
  label: string;
  preview: string;
  required: boolean;
};

export type HtmlTemplateDocument = {
  id: string;
  filename: string;
  updated_at: string | null;
  html: string;
  variables: HtmlTemplateVariables;
  zones: HtmlTemplateZone[];
};

export type GeneratedWorkflowHtml = {
  filename: string;
  html: string;
  document_id?: string;
  version_id?: string;
  version_number?: number | null;
  download_url?: string;
};

const TEMPLATE_VAR_RE = /{{(?!{)\s*([A-Za-z0-9_-]{1,64})\s*}}/g;
const TEMPLATE_RAW_VAR_RE = /{{{\s*([A-Za-z0-9_-]{1,64})\s*}}}/g;
const TEMPLATE_BIND_RE = /data-mike-bind=["']([A-Za-z0-9_-]{1,64})["']/g;
const TEMPLATE_BIND_HTML_RE = /data-mike-bind-html=["']([A-Za-z0-9_-]{1,64})["']/g;
const TEMPLATE_ZONE_RE = /data-mike-zone-id=["']([A-Za-z0-9_-]{1,64})["']/g;
const TEMPLATE_ZONE_KIND_RE = /data-mike-zone-kind=["']([A-Za-z0-9_-]{1,32})["']/i;
const UNUSED_ZONE_SENTINEL = "__MIKE_ZONE_UNUSED__";
const CANONICAL_TEXT_VARIABLES = new Set([
  "title",
  "subtitle",
  "analysis_date",
  "author",
  "organization",
  "references",
  "verdict",
  "executive_summary",
  "conclusion",
]);
const CANONICAL_HTML_VARIABLES = new Set([
  "introduction_html",
  "facts_html",
  "analysis_html",
  "risk_table_html",
  "clauses_table_html",
  "questions_html",
  "recommendations_html",
  "conclusion_html",
]);
const DEFAULT_CANVAS_TEMPLATE_BLOCK = `
<template data-mike-template-content="true">
  <h2>Risques prioritaires</h2>
  {{{risk_table_html}}}
  <h2>Clauses sensibles</h2>
  {{{clauses_table_html}}}
  <h2>Questions a clarifier</h2>
  {{{questions_html}}}
  <h2>Recommandations</h2>
  {{{recommendations_html}}}
</template>`;

const DEFAULT_CANVAS_TEMPLATE_STYLE = `
.mike-template-content{margin-top:28px}
.mike-template-content h2{margin-top:22px}
.mike-template-table{border-collapse:collapse;width:100%;table-layout:fixed;margin:10px 0 18px;font-size:.92em}
.mike-template-table th,.mike-template-table td{border:1px solid #d1d5db;padding:7px 9px;vertical-align:top;overflow-wrap:anywhere}
.mike-template-table th{background:#f3f4f6;text-align:left;font-weight:700}
.mike-template-list{margin:8px 0 18px;padding-left:1.2em}
.mike-template-list li{margin:0 0 6px}`;

function uniqueSorted(values: Iterable<string>): string[] {
  return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
}

function stripTags(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeZoneKind(value: string | undefined): HtmlTemplateZone["kind"] {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "title" || normalized === "text" || normalized === "html" || normalized === "table" || normalized === "list" || normalized === "aside" || normalized === "footer") return normalized;
  return "html";
}

function canonicalTemplateVariableName(name: string, wantsHtml: boolean): string {
  const normalized = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  if (!normalized) return wantsHtml ? "analysis_html" : "executive_summary";
  if (CANONICAL_TEXT_VARIABLES.has(normalized)) return normalized;
  if (CANONICAL_HTML_VARIABLES.has(normalized)) return normalized;

  if (normalized.includes("risk") || normalized.includes("risque")) return "risk_table_html";
  if (normalized.includes("clause")) return "clauses_table_html";
  if (normalized.includes("question")) return "questions_html";
  if (normalized.includes("recommend") || normalized.includes("recommand") || normalized.includes("action")) return "recommendations_html";
  if (normalized.includes("fact") || normalized.includes("fait") || normalized.includes("evidence") || normalized.includes("source")) return "facts_html";
  if (normalized.includes("intro") || normalized.includes("objet") || normalized.includes("context")) return "introduction_html";
  if (normalized.includes("conclu")) return wantsHtml ? "conclusion_html" : "conclusion";
  if (normalized.includes("date")) return "analysis_date";
  if (normalized.includes("author") || normalized.includes("auteur")) return "author";
  if (normalized.includes("org") || normalized.includes("client")) return "organization";
  if (normalized.includes("ref")) return "references";
  if (normalized.includes("title") || normalized.includes("titre")) return "title";
  if (normalized.includes("subtitle") || normalized.includes("sous_titre")) return "subtitle";
  if (normalized.includes("verdict") || normalized.includes("decision")) return "verdict";
  if (normalized.includes("summary") || normalized.includes("resume") || normalized.includes("synthese")) return "executive_summary";
  if (
    normalized.includes("analysis") ||
    normalized.includes("analyse") ||
    normalized.includes("reading") ||
    normalized.includes("lecture") ||
    normalized.includes("avocat") ||
    normalized.includes("lawyer") ||
    normalized.includes("froussard") ||
    normalized.includes("worrier") ||
    normalized.includes("strategy") ||
    normalized.includes("strategie") ||
    normalized.includes("legal") ||
    normalized.includes("juridique")
  ) return "analysis_html";

  return wantsHtml ? "analysis_html" : "executive_summary";
}

export function normalizeHtmlTemplateVariables(html: string): string {
  return html
    .replace(TEMPLATE_BIND_HTML_RE, (_match, name: string) => `data-mike-bind-html="${canonicalTemplateVariableName(name, true)}"`)
    .replace(TEMPLATE_BIND_RE, (_match, name: string) => `data-mike-bind="${canonicalTemplateVariableName(name, false)}"`)
    .replace(TEMPLATE_RAW_VAR_RE, (_match, name: string) => `{{{${canonicalTemplateVariableName(name, true)}}}}`)
    .replace(TEMPLATE_VAR_RE, (_match, name: string) => `{{${canonicalTemplateVariableName(name, false)}}}`);
}

export function extractTemplateVariables(html: string): HtmlTemplateVariables {
  const raw = [
    ...[...html.matchAll(TEMPLATE_RAW_VAR_RE)].map((match) => match[1]),
    ...[...html.matchAll(TEMPLATE_BIND_HTML_RE)].map((match) => match[1]),
  ];
  const escaped = [
    ...[...html.matchAll(TEMPLATE_VAR_RE)].map((match) => match[1]),
    ...[...html.matchAll(TEMPLATE_BIND_RE)].map((match) => match[1]),
  ];
  return { escaped: uniqueSorted(escaped), raw: uniqueSorted(raw) };
}

export function extractTemplateZones(html: string): HtmlTemplateZone[] {
  const zones = new Map<string, HtmlTemplateZone>();
  const openPattern = /<([A-Za-z][A-Za-z0-9:-]*)([^>]*\sdata-mike-zone-id=["']([A-Za-z0-9_-]{1,64})["'][^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = openPattern.exec(html))) {
    const [openTag, tagName, attrs, id] = match;
    if (zones.has(id)) continue;
    const openEnd = match.index + openTag.length;
    const kind = normalizeZoneKind(attrs.match(TEMPLATE_ZONE_KIND_RE)?.[1]);
    const label = attrs.match(/data-mike-zone-label=["']([^"']{1,120})["']/i)?.[1]?.trim() || id.replace(/_/g, " ");
    const required = !/data-mike-zone-required=["']false["']/i.test(attrs);
    const tagPattern = new RegExp(`<\\/?${tagName}(?:\\s[^>]*)?>`, "gi");
    tagPattern.lastIndex = openEnd;
    let depth = 1;
    let closeStart = -1;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = tagPattern.exec(html))) {
      const token = tagMatch[0];
      if (/^<\//.test(token)) {
        depth -= 1;
        if (depth === 0) {
          closeStart = tagMatch.index;
          break;
        }
      } else if (!/\/>$/.test(token)) {
        depth += 1;
      }
    }
    const innerHtml = closeStart >= 0 ? html.slice(openEnd, closeStart) : "";
    zones.set(id, {
      id,
      kind,
      label,
      preview: stripTags(innerHtml).slice(0, 180),
      required,
    });
  }
  for (const id of html.matchAll(TEMPLATE_ZONE_RE)) {
    if (!zones.has(id[1])) {
      zones.set(id[1], {
        id: id[1],
        kind: "html",
        label: id[1].replace(/_/g, " "),
        preview: "",
        required: true,
      });
    }
  }
  return Array.from(zones.values());
}

function hasTemplateVariables(html: string): boolean {
  const variables = extractTemplateVariables(html);
  return variables.escaped.length > 0 || variables.raw.length > 0 || extractTemplateZones(html).length > 0;
}

function addDefaultCanvasTemplateStyle(html: string): string {
  if (html.includes("data-mike-template-content")) return html;
  if (/<\/style>/i.test(html)) {
    return html.replace(/<\/style>/i, `${DEFAULT_CANVAS_TEMPLATE_STYLE}\n</style>`);
  }
  const styleTag = `<style>${DEFAULT_CANVAS_TEMPLATE_STYLE}</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${styleTag}</head>`);
  return `${styleTag}${html}`;
}

export function ensureHtmlCanvasTemplate(html: string): string {
  html = normalizeHtmlTemplateVariables(html);
  if (hasTemplateVariables(html)) return html;
  const withStyle = addDefaultCanvasTemplateStyle(html);
  if (/<\/main>/i.test(withStyle)) {
    return withStyle.replace(/<\/main>/i, `${DEFAULT_CANVAS_TEMPLATE_BLOCK}</main>`);
  }
  if (/<\/div>\s*<\/body>/i.test(withStyle)) {
    return withStyle.replace(/<\/div>\s*<\/body>/i, `${DEFAULT_CANVAS_TEMPLATE_BLOCK}</div></body>`);
  }
  if (/<\/body>/i.test(withStyle)) {
    return withStyle.replace(/<\/body>/i, `${DEFAULT_CANVAS_TEMPLATE_BLOCK}</body>`);
  }
  return `${withStyle}${DEFAULT_CANVAS_TEMPLATE_BLOCK}`;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function valueToText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => valueToText(item)).filter(Boolean).join(" - ");
  return JSON.stringify(value, null, 2);
}

function firstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  }
  return "";
}

function arrayFrom(data: Record<string, unknown>, key: string): unknown[] {
  const value = data[key];
  return Array.isArray(value) ? value : [];
}

function firstValue(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value != null && String(value).trim().length > 0) return value;
  }
  return undefined;
}

function firstArray(record: Record<string, unknown>, keys: string[]): unknown[] {
  for (const key of keys) {
    const value = arrayFrom(record, key);
    if (value.length > 0) return value;
  }
  return [];
}

function htmlTable(headers: string[], rows: string[][]): string {
  if (!rows.length) return "";
  return `<table class="mike-template-table"><thead><tr>${headers
    .map((header) => `<th>${escapeHtml(header)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${headers.map((_, index) => `<td>${escapeHtml(row[index] ?? "")}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

function htmlList(items: unknown[]): string {
  const values = items
    .map((item) => (typeof item === "object" && item !== null ? firstString(item as Record<string, unknown>, ["text", "label", "question", "recommendation", "title"]) : valueToText(item)))
    .filter((item) => item.trim().length > 0);
  if (!values.length) return "";
  return `<ul class="mike-template-list">${values.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function htmlParagraphs(value: unknown): string {
  const values = Array.isArray(value)
    ? value.map((item) => valueToText(item))
    : String(value ?? "")
      .split(/\n{2,}/)
      .map((item) => item.trim());
  const paragraphs = values.filter((item) => item.length > 0);
  return paragraphs.map((item) => `<p>${escapeHtml(item)}</p>`).join("");
}

export function buildHtmlHelpers(data: Record<string, unknown>): Record<string, string> {
  const risks = arrayFrom(data, "risks").filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));
  const clauses = arrayFrom(data, "clauses").filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item));

  return {
    analysis_date: new Date().toISOString().slice(0, 10),
    author: "Mike Canvas",
    executive_summary_html: htmlParagraphs(firstValue(data, ["executive_summary", "summary", "synthese", "resume"])),
    facts_html: htmlList(firstArray(data, ["facts", "key_facts", "contract_facts", "points_cles", "points clés"])),
    analysis_html: htmlParagraphs(firstValue(data, [
      "analysis",
      "legal_analysis",
      "analyse",
      "final_analysis",
      "avocat_analysis",
      "lawyer_analysis",
      "froussard_analysis",
      "cautious_analysis",
    ])),
    introduction_html: htmlParagraphs(firstValue(data, ["introduction", "executive_summary", "summary", "synthese", "resume", "verdict"])),
    conclusion_html: htmlParagraphs(firstValue(data, ["conclusion", "recommendation_finale", "final_recommendation", "verdict"])),
    risk_table_html: htmlTable(
      ["Risque", "Gravite", "Probabilite", "Recommandation"],
      risks.map((risk) => [
        firstString(risk, ["risk", "risque", "title", "point"]),
        firstString(risk, ["severity", "gravite", "gravity", "level"]),
        firstString(risk, ["probability", "probabilite", "likelihood"]),
        firstString(risk, ["recommendation", "action", "mitigation"]),
      ]),
    ),
    clauses_table_html: htmlTable(
      ["Clause", "Point sensible", "Action"],
      clauses.map((clause) => [
        firstString(clause, ["clause", "theme", "title"]),
        firstString(clause, ["issue", "sensitivity", "point", "why"]),
        firstString(clause, ["recommendation", "action"]),
      ]),
    ),
    questions_html: htmlList(arrayFrom(data, "questions")),
    recommendations_html: htmlList(arrayFrom(data, "recommendations")),
  };
}

function valueForTemplateName(data: Record<string, unknown>, helpers: Record<string, string>, name: string): unknown {
  const direct = data[name];
  if (direct != null && String(direct).length > 0) return direct;
  return helpers[name];
}

function replaceBoundElements(
  html: string,
  attrName: "data-mike-bind" | "data-mike-bind-html" | "data-mike-zone-id",
  replacer: (name: string, innerHtml: string, context: { tagName: string; attrs: string }) => string | null | { replaceElement: true; html: string },
): string {
  const attrPattern = attrName.replaceAll("-", "\\-");
  const openPattern = new RegExp(
    `<([A-Za-z][A-Za-z0-9:-]*)([^>]*\\s${attrPattern}=["']([A-Za-z0-9_-]{1,64})["'][^>]*)>`,
    "gi",
  );
  let result = "";
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = openPattern.exec(html))) {
    const [openTag, tagName, attrs, name] = match;
    const openStart = match.index;
    if (openStart < cursor) continue;
    const openEnd = openStart + openTag.length;
    const tagPattern = new RegExp(`<\\/?${tagName}(?:\\s[^>]*)?>`, "gi");
    tagPattern.lastIndex = openEnd;
    let depth = 1;
    let closeStart = -1;
    let closeEnd = -1;
    let tagMatch: RegExpExecArray | null;

    while ((tagMatch = tagPattern.exec(html))) {
      const token = tagMatch[0];
      if (/^<\//.test(token)) {
        depth -= 1;
        if (depth === 0) {
          closeStart = tagMatch.index;
          closeEnd = tagMatch.index + token.length;
          break;
        }
      } else if (!/\/>$/.test(token)) {
        depth += 1;
      }
    }

    if (closeStart < 0) continue;
    const innerHtml = html.slice(openEnd, closeStart);
    const replacement = replacer(name, innerHtml, { tagName, attrs });
    result += html.slice(cursor, openStart);
    if (replacement === null) {
      result += html.slice(openStart, closeEnd);
    } else if (typeof replacement === "object") {
      result += replacement.html;
    } else {
      result += `<${tagName}${attrs}>${replacement}</${tagName}>`;
    }
    cursor = closeEnd;
    openPattern.lastIndex = cursor;
  }

  return result + html.slice(cursor);
}

function assertTemplateData(data: unknown): Record<string, unknown> {
  if (typeof data === "string") {
    try {
      const parsed = JSON.parse(data) as unknown;
      return assertTemplateData(parsed);
    } catch {
      throw new Error("Template HTML: data_json must be a valid JSON object.");
    }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Template HTML: data_json must be an object.");
  }
  return data as Record<string, unknown>;
}

function normalizeRenderedA4PrintCss(html: string): string {
  const looksLikeA4 = /data-dw-page-width=["']595\.3pt["']/i.test(html)
    || /width\s*:\s*210mm/i.test(html)
    || /@page\s*{\s*size\s*:\s*A4/i.test(html);
  if (!looksLikeA4) return html;
  const css = `<style data-mike-a4-print-normalize="true">
@page { size: A4; margin: 18mm; }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  .dw-document, .page {
    width: auto !important;
    min-height: auto !important;
    margin: 0 !important;
    padding: 0 !important;
    max-width: none !important;
    box-shadow: none !important;
    transform: none !important;
    zoom: 1 !important;
  }
  .dw-table, .dw-tr, .dw-td, .section-table {
    break-inside: auto !important;
    page-break-inside: auto !important;
  }
}
</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${css}\n</head>`);
  return `${css}\n${html}`;
}

function withDisabledZones(dataInput: unknown, disabledZoneIds?: string[]): unknown {
  const disabled = (disabledZoneIds ?? []).map((id) => id.trim()).filter(Boolean);
  if (!disabled.length || !dataInput || typeof dataInput !== "object" || Array.isArray(dataInput)) return dataInput;
  const data = dataInput as Record<string, unknown>;
  const zones = data.zones && typeof data.zones === "object" && !Array.isArray(data.zones)
    ? { ...(data.zones as Record<string, unknown>) }
    : {};
  for (const zoneId of disabled) {
    zones[zoneId] = UNUSED_ZONE_SENTINEL;
  }
  return { ...data, zones };
}

export function renderHtmlTemplate(templateHtml: string, dataInput: unknown): { html: string; variables: HtmlTemplateVariables } {
  const data = assertTemplateData(dataInput);
  const helpers = buildHtmlHelpers(data);
  const templateSource = ensureHtmlCanvasTemplate(templateHtml);
  const variables = extractTemplateVariables(templateSource);
  const zones = extractTemplateZones(templateSource);
  const missing = new Set<string>();

  const zoneValues = data.zones && typeof data.zones === "object" && !Array.isArray(data.zones)
    ? data.zones as Record<string, unknown>
    : null;

  const withZones = zones.length
    ? replaceBoundElements(templateSource, "data-mike-zone-id", (zoneId, _innerHtml, context) => {
      const zone = zones.find((item) => item.id === zoneId);
      const value = zoneValues?.[zoneId];
      if (value === UNUSED_ZONE_SENTINEL) return "";
      if (value == null || String(value).length === 0) {
        if (zone?.required !== false) missing.add(zoneId);
        return "";
      }
      const kind = zone?.kind ?? "html";
      if (kind === "table" && context.tagName.toLowerCase() === "table") {
        const htmlValue = String(value).trim();
        if (/^<table[\s>]/i.test(htmlValue)) return { replaceElement: true, html: htmlValue };
      }
      return kind === "title" || kind === "text" || kind === "footer"
        ? escapeHtml(valueToText(value))
        : String(value);
    })
    : templateSource;

  const withBoundHtml = replaceBoundElements(withZones, "data-mike-bind-html", (rawName) => {
    const value = valueForTemplateName(data, helpers, rawName);
    if (value == null || String(value).length === 0) {
      missing.add(rawName);
      return "";
    }
    return String(value);
  });

  const withBoundText = replaceBoundElements(withBoundHtml, "data-mike-bind", (rawName) => {
    const value = valueForTemplateName(data, helpers, rawName);
    if (value == null || String(value).length === 0) {
      missing.add(rawName);
      return "";
    }
    return escapeHtml(valueToText(value));
  });

  const html = withBoundText
    .replace(TEMPLATE_RAW_VAR_RE, (_match, rawName: string) => {
      const value = valueForTemplateName(data, helpers, rawName);
      if (value == null || String(value).length === 0) {
        missing.add(rawName);
        return "";
      }
      return String(value);
    })
    .replace(TEMPLATE_VAR_RE, (_match, rawName: string) => {
      const value = valueForTemplateName(data, helpers, rawName);
      if (value == null || String(value).length === 0) {
        missing.add(rawName);
        return "";
      }
      return escapeHtml(valueToText(value));
    })
    .replace(/<template([^>]*)data-mike-template-content="true"([^>]*)>/gi, '<section$1data-mike-template-content="true"$2 class="mike-template-content">')
    .replace(/<\/template>/gi, "</section>");

  if (missing.size > 0) {
    const zoneMissing = Array.from(missing).filter((name) => zones.some((zone) => zone.id === name));
    if (zoneMissing.length) {
      throw new Error(`Template HTML: missing zone output(s): ${zoneMissing.sort().join(", ")}.`);
    }
    throw new Error(`Template HTML: missing variable(s): ${Array.from(missing).sort().join(", ")}.`);
  }
  return { html: normalizeRenderedA4PrintCss(html), variables };
}

export async function loadHtmlTemplateDocument(params: {
  db: Db;
  userId: string;
  userEmail?: string | null;
  projectId: string;
  documentId: string;
}): Promise<HtmlTemplateDocument> {
  const access = await checkProjectAccess(params.projectId, params.userId, params.userEmail ?? undefined, params.db);
  if (!access.ok) throw new Error("Project not found.");

  const { data: doc, error } = await params.db
    .from("documents")
    .select("id, filename, file_type, status, project_id, updated_at")
    .eq("id", params.documentId)
    .eq("project_id", params.projectId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!doc || doc.status !== "ready" || doc.file_type !== "html") {
    throw new Error("HTML template document not found or not ready.");
  }

  const version = await loadActiveVersion(params.documentId, params.db);
  if (!version?.storage_path) throw new Error("HTML template has no active version.");
  const bytes = await downloadFile(version.storage_path);
  if (!bytes) throw new Error("HTML template could not be read from storage.");
  const html = Buffer.from(bytes).toString("utf8");
  return {
    id: doc.id as string,
    filename: doc.filename as string,
    updated_at: (doc.updated_at as string | null) ?? null,
    html,
    variables: extractTemplateVariables(html),
    zones: extractTemplateZones(html),
  };
}

export async function resolveHtmlTemplateProjectId(params: {
  db: Db;
  userId: string;
  userEmail?: string | null;
  documentId: string;
}): Promise<string | null> {
  const { data: doc, error } = await params.db
    .from("documents")
    .select("id, project_id, file_type, status")
    .eq("id", params.documentId)
    .maybeSingle();
  if (error || !doc || doc.file_type !== "html" || doc.status !== "ready") return null;
  const projectId = typeof doc.project_id === "string" ? doc.project_id : null;
  if (!projectId) return null;
  const access = await checkProjectAccess(projectId, params.userId, params.userEmail ?? undefined, params.db);
  return access.ok ? projectId : null;
}

function safeHtmlFilename(title: string): string {
  const stem = title.replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 80) || "rendu-html";
  return stem.toLowerCase().endsWith(".html") ? stem : `${stem}.html`;
}

export async function saveRenderedHtmlDocument(params: {
  db: Db;
  userId: string;
  projectId: string | null;
  html: string;
  outputTitle?: string | null;
}): Promise<GeneratedWorkflowHtml> {
  const filename = safeHtmlFilename(params.outputTitle || "Rendu Canvas HTML");
  const content = Buffer.from(params.html, "utf8");
  const documentId = crypto.randomUUID();
  const storagePath = generatedDocKey(params.userId, documentId.replace(/-/g, ""), filename);
  await uploadFile(
    storagePath,
    content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) as ArrayBuffer,
    "text/html; charset=utf-8",
  );

  const { data: doc, error: docErr } = await params.db
    .from("documents")
    .insert({
      id: documentId,
      project_id: params.projectId,
      filename,
      file_type: "html",
      user_id: params.userId,
      size_bytes: content.byteLength,
      status: "ready",
    })
    .select("id")
    .single();
  if (docErr || !doc?.id) throw new Error(docErr?.message || "Failed to create HTML document.");

  const { data: version, error: versionErr } = await params.db
    .from("document_versions")
    .insert({
      document_id: doc.id,
      version_number: 1,
      storage_path: storagePath,
      source: "generated",
      display_name: filename,
    })
    .select("id, version_number")
    .single();
  if (versionErr || !version?.id) throw new Error(versionErr?.message || "Failed to create HTML document version.");

  await params.db.from("documents").update({ current_version_id: version.id }).eq("id", doc.id);

  return {
    filename,
    html: params.html,
    document_id: doc.id as string,
    version_id: version.id as string,
    version_number: (version.version_number as number | null) ?? 1,
    download_url: buildDownloadUrl(storagePath, filename),
  };
}

export async function renderHtmlTemplateForProject(params: {
  db: Db;
  userId: string;
  userEmail?: string | null;
  projectId: string;
  outputProjectId?: string | null;
  templateDocumentId: string;
  data: unknown;
  outputTitle?: string | null;
  saveToProject?: boolean;
  disabledZoneIds?: string[];
}): Promise<GeneratedWorkflowHtml & { variables: HtmlTemplateVariables }> {
  const template = await loadHtmlTemplateDocument({
    db: params.db,
    userId: params.userId,
    userEmail: params.userEmail,
    projectId: params.projectId,
    documentId: params.templateDocumentId,
  });
  const rendered = renderHtmlTemplate(template.html, withDisabledZones(params.data, params.disabledZoneIds));
  const outputTitle = params.outputTitle || template.filename.replace(/\.html$/i, " - rendu");
  if (params.saveToProject === false) {
    return {
      filename: safeHtmlFilename(outputTitle),
      html: rendered.html,
      variables: rendered.variables,
    };
  }
  const saved = await saveRenderedHtmlDocument({
    db: params.db,
    userId: params.userId,
    projectId: params.outputProjectId === undefined ? params.projectId : params.outputProjectId,
    html: rendered.html,
    outputTitle,
  });
  return { ...saved, variables: rendered.variables };
}
