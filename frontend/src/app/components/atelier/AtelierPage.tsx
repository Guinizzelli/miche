"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { WandSparkles } from "lucide-react";
import {
    applyAtelierDocumentFont,
    checkAtelierHtmlTemplate,
    editAtelierHtml,
    generateAtelierDocwowHtmlFromImage,
    generateAtelierStyleMoodboard,
    listProjectHtmlTemplates,
    listProjects,
    optimizeAtelierPrompt,
    templateizeAtelierHtml,
    saveProjectHtmlTemplate,
    type AtelierMoodboardImage,
} from "@/app/lib/mikeApi";
import type { HtmlTemplateDocument, Project as MikeProject } from "@/app/components/shared/types";

const DEFAULT_STYLE_PROMPT =
    "Decris librement le style visuel du template a generer.";

const IMAGE_PRESETS = [
    {
        id: "low",
        label: "Eco",
        description: "gpt-image-1, qualite low",
        model: "gpt-image-1",
        quality: "low" as const,
    },
    {
        id: "mid",
        label: "Mid",
        description: "gpt-image-1, qualite medium",
        model: "gpt-image-1",
        quality: "medium" as const,
    },
];

const PROMPT_OPTIMIZER_MODELS = [
    { id: "__default", label: "Modele Mike par defaut" },
    { id: "gpt-6-luna", label: "GPT-6 Luna" },
    { id: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
];

const DOCUMENT_FONT_OPTIONS = [
    { id: "latex", label: "Mike LaTeX", description: "Computer Modern, vrai rendu LaTeX" },
    { id: "academic", label: "Mike Academic", description: "STIX Two Text, doctrinal" },
    { id: "editorial", label: "Mike Editorial", description: "Source Serif 4, moderne" },
    { id: "premium", label: "Mike Premium Serif", description: "Cormorant, elegant" },
] as const;

type DocumentFontId = (typeof DOCUMENT_FONT_OPTIONS)[number]["id"];

const OUTPUT_FORMATS = [
    { id: "a4", label: "A4", description: "Note, memo, analyse ou rapport court." },
    { id: "dashboard", label: "Dashboard", description: "Verdict, cartes, scores, tableaux." },
    { id: "mindmap", label: "Carte mentale", description: "Centre, branches, clusters." },
    { id: "slide_landscape", label: "Slide paysage", description: "Format 16:9 pour presentation." },
    { id: "letter", label: "Lettre / courrier", description: "Courrier formel avec objet et signature." },
] as const;

type AtelierOutputFormat = (typeof OUTPUT_FORMATS)[number]["id"];

function buildAtelierPreviewHtml(directionId: string, styleTitle: string) {
    const title = escapeHtml(styleTitle || "Titre du document");
    if (directionId === "visual_memo") {
        return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#fff;color:#111827;font-family:Aptos,Arial,sans-serif;font-size:14px;line-height:1.55}
.page{width:680px;min-height:860px;margin:0 auto;padding:48px 56px;box-sizing:border-box}
.kicker{font-size:11px;text-transform:uppercase;letter-spacing:.18em;color:#6b7280;margin:0 0 8px}
h1{font-size:26px;line-height:1.15;margin:0 0 4px;font-weight:700}
.meta{font-size:13px;color:#6b7280;margin:0 0 18px}.rule{border-bottom:1.4px solid #111827;margin-bottom:20px}
.verdict{border:1px solid #d1d5db;background:#f8fafc;border-radius:8px;padding:16px;margin:18px 0 24px}
.label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#6b7280;font-weight:700}.verdict strong{display:block;margin-top:8px;font-size:18px}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;margin:22px 0 8px}
p{margin:0 0 10px}table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:12px}th,td{border:1px solid #d1d5db;padding:6px 8px;vertical-align:top}th{background:#f3f4f6;text-align:left}
</style></head><body><main class="page"><p class="kicker">Memo visuel</p><h1>${title}</h1><p class="meta">Projet / Reference / Date</p><div class="rule"></div><section class="verdict"><span class="label">Synthese</span><strong>Idee principale ou message d'ouverture.</strong></section><h2>Section</h2><p>Structure orientee lecture rapide, avec blocs courts et hierarchy nette.</p><h2>Tableau compact</h2><table><tr><th style="width:28%">Sujet</th><th style="width:18%">Statut</th><th>Description</th></tr><tr><td>Point cle</td><td>A suivre</td><td>Information courte servant a visualiser le rendu.</td></tr></table></main></body></html>`;
    }
    if (directionId === "editorial_two_columns") {
        return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#fff;color:#111827;font-family:"Times New Roman",Times,serif;font-size:13px;line-height:1.5}
.page{width:680px;min-height:860px;margin:0 auto;padding:46px 54px;box-sizing:border-box}
.date{text-align:right;font-style:italic;margin:0 0 22px}h1{max-width:560px;margin:0 auto 8px;text-align:center;font-size:32px;line-height:1.1;font-weight:500}
.subtitle{text-align:center;font-style:italic;color:#6b7280;font-size:19px;margin:0 0 28px}
.refs{border-top:1.3px solid #111827;border-bottom:1.3px solid #111827;padding:10px 0;margin:0 0 30px}
.columns{display:grid;grid-template-columns:1fr 1fr;gap:34px;text-align:justify}.columns h2{font-size:21px;line-height:1.15;margin:0 0 18px;font-weight:700}.columns p{margin:0 0 14px}.quote{font-style:italic}
</style></head><body><main class="page"><p class="date">Date</p><h1>${title}</h1><p class="subtitle">Sous-titre editorial ou question centrale</p><div class="refs"><strong>Auteur</strong> - Organisation - References</div><section class="columns"><div><h2>I. Premiere section</h2><p>Exemple de colonne dense, inspiree d'un article ou d'une note editoriale.</p><p>Les paragraphes sont compacts, avec une logique de lecture comparative.</p></div><div><h2>II. Portee pratique</h2><p>La deuxieme colonne accueille un developpement complementaire.</p><p class="quote">Citation ou extrait important mis en evidence.</p></div></section></main></body></html>`;
    }
    return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#fff;color:#111827;font-family:"Times New Roman",Times,serif;font-size:14px;line-height:1.55}
.page{width:680px;min-height:860px;margin:0 auto;padding:48px 58px;box-sizing:border-box}.date{text-align:right;font-style:italic;margin:0 0 20px}
h1{font-size:25px;line-height:1.15;margin:0 0 26px}.author{display:flex;gap:20px;align-items:center;border-bottom:1.4px solid #111827;padding-bottom:18px;margin-bottom:22px}
.logo{width:56px;height:56px;border:1px solid #d1d5db;display:flex;align-items:center;justify-content:center}.author strong{font-size:18px}h2{font-size:18px;margin:22px 0 8px}p{margin:0 0 10px}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:12px;line-height:1.35}th,td{border:1px solid #d1d5db;padding:6px 8px;vertical-align:top}th{background:#f3f4f6;text-align:left}
</style></head><body><main class="page"><p class="date">Date</p><h1>${title}</h1><section class="author"><div class="logo">Logo</div><div><strong>Auteur</strong><p>Organisation<br>Equipe ou projet</p></div></section><p>Paragraphe introductif neutre destine a tester la densite, les marges, la typographie et le rythme general du document.</p><h2>Section principale</h2><p>Exemple de contenu generique permettant de visualiser le rendu sans exposer de donnees personnelles ou professionnelles.</p><h2>Tableau compact</h2><table><tr><th style="width:34%">Sujet</th><th style="width:16%">Statut</th><th>Description</th></tr><tr><td>Point cle</td><td>Ouvert</td><td>Texte court destine a visualiser la table.</td></tr></table></main></body></html>`;
}

function escapeHtml(value: string) {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function safeHtmlTemplateFilename(value: string) {
    const cleaned = value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[\\/:*?"<>|]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    return `${cleaned || "template-html"}.html`;
}

function htmlHasMikeVariables(html: string) {
    return /{{{?\s*[A-Za-z0-9_-]{1,64}\s*}?}}/.test(html)
        || /data-mike-bind(?:-html)?=["'][A-Za-z0-9_-]{1,64}["']/.test(html)
        || /data-mike-zone-id=["'][A-Za-z0-9_-]{1,64}["']/.test(html);
}

function htmlHasMikeZones(html: string) {
    return /data-mike-zone-id=["'][A-Za-z0-9_-]{1,64}["']/.test(html);
}

function canonicalMikeVariableName(name: string, wantsHtml: boolean) {
    const normalized = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const textVars = new Set(["title", "subtitle", "analysis_date", "author", "organization", "references", "verdict", "executive_summary", "conclusion"]);
    const htmlVars = new Set(["introduction_html", "facts_html", "analysis_html", "risk_table_html", "clauses_table_html", "questions_html", "recommendations_html", "conclusion_html"]);
    if (textVars.has(normalized) || htmlVars.has(normalized)) return normalized;
    if (normalized.includes("risk") || normalized.includes("risque")) return "risk_table_html";
    if (normalized.includes("clause")) return "clauses_table_html";
    if (normalized.includes("question")) return "questions_html";
    if (normalized.includes("recommend") || normalized.includes("recommand") || normalized.includes("action")) return "recommendations_html";
    if (normalized.includes("fact") || normalized.includes("fait") || normalized.includes("source")) return "facts_html";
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

function normalizeMikeTemplateVariables(html: string) {
    return html
        .replace(/data-mike-bind-html=["']([A-Za-z0-9_-]{1,64})["']/g, (_match, name: string) => `data-mike-bind-html="${canonicalMikeVariableName(name, true)}"`)
        .replace(/data-mike-bind=["']([A-Za-z0-9_-]{1,64})["']/g, (_match, name: string) => `data-mike-bind="${canonicalMikeVariableName(name, false)}"`)
        .replace(/{{{\s*([A-Za-z0-9_-]{1,64})\s*}}}/g, (_match, name: string) => `{{{${canonicalMikeVariableName(name, true)}}}}`)
        .replace(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g, (_match, name: string) => `{{${canonicalMikeVariableName(name, false)}}}`);
}

const MIKE_CANVAS_TEMPLATE_BLOCK = `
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

const MIKE_CANVAS_TEMPLATE_STYLE = `
.mike-template-content{margin-top:28px}
.mike-template-content h2{margin-top:22px}
.mike-template-table{border-collapse:collapse;width:100%;table-layout:fixed;margin:10px 0 18px;font-size:.92em}
.mike-template-table th,.mike-template-table td{border:1px solid #d1d5db;padding:7px 9px;vertical-align:top;overflow-wrap:anywhere}
.mike-template-table th{background:#f3f4f6;text-align:left;font-weight:700}
.mike-template-list{margin:8px 0 18px;padding-left:1.2em}
.mike-template-list li{margin:0 0 6px}`;

function addMikeTemplateStyle(html: string) {
    if (html.includes("data-mike-template-content")) return html;
    if (/<\/style>/i.test(html)) {
        return html.replace(/<\/style>/i, `${MIKE_CANVAS_TEMPLATE_STYLE}\n</style>`);
    }
    const styleTag = `<style>${MIKE_CANVAS_TEMPLATE_STYLE}</style>`;
    if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${styleTag}</head>`);
    return `${styleTag}${html}`;
}

function makeHtmlCanvasTemplate(html: string) {
    html = normalizeMikeTemplateVariables(html);
    if (htmlHasMikeVariables(html)) return html;
    const withStyle = addMikeTemplateStyle(html);
    if (/<\/main>/i.test(withStyle)) {
        return withStyle.replace(/<\/main>/i, `${MIKE_CANVAS_TEMPLATE_BLOCK}</main>`);
    }
    if (/<\/div>\s*<\/body>/i.test(withStyle)) {
        return withStyle.replace(/<\/div>\s*<\/body>/i, `${MIKE_CANVAS_TEMPLATE_BLOCK}</div></body>`);
    }
    if (/<\/body>/i.test(withStyle)) {
        return withStyle.replace(/<\/body>/i, `${MIKE_CANVAS_TEMPLATE_BLOCK}</body>`);
    }
    return `${withStyle}${MIKE_CANVAS_TEMPLATE_BLOCK}`;
}

type AtelierMode = "image" | "direct" | "html" | "image_html" | "edit_html";
type HtmlVariableReportValue = {
    variables: { escaped: string[]; raw: string[] };
    zones?: unknown[];
    has_mike_zones?: boolean;
    has_mike_variables: boolean;
    unknown_variables: string[];
    is_standard: boolean;
};
type HtmlVariableReport = HtmlVariableReportValue | null;

type MikeTemplateZonePreview = {
    id: string;
    kind?: string;
    label?: string;
    preview?: string;
    required?: boolean;
};

const MIKE_ZONE_KIND_OPTIONS = ["title", "text", "html", "table", "list", "aside", "footer"] as const;

function normalizeTemplateZonePreview(zone: unknown): MikeTemplateZonePreview | null {
    if (!zone || typeof zone !== "object") return null;
    const record = zone as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : "";
    if (!id) return null;
    return {
        id,
        kind: typeof record.kind === "string" ? record.kind : undefined,
        label: typeof record.label === "string" ? record.label : undefined,
        preview: typeof record.preview === "string" ? record.preview : undefined,
        required: typeof record.required === "boolean" ? record.required : undefined,
    };
}

function htmlWithVisibleMikeZones(html: string) {
    if (!html || !/data-mike-zone-id=/i.test(html)) return html;
    const style = `<style id="mike-zone-preview-style">
[data-mike-zone-id]{position:relative!important;outline:2px solid #10b981!important;outline-offset:3px!important;background-image:linear-gradient(rgba(16,185,129,.08),rgba(16,185,129,.08))!important}
[data-mike-zone-id]::before{content:attr(data-mike-zone-id) " · " attr(data-mike-zone-kind);position:absolute;top:-22px;left:0;z-index:999999;background:#10b981;color:#fff;font:700 11px/1.2 Arial,sans-serif;padding:4px 6px;border-radius:4px;letter-spacing:0;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.16)}
</style>`;
    if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${style}</head>`);
    return `${style}${html}`;
}

function mutateHtmlZone(html: string, zoneId: string, mutate: (element: Element) => void) {
    if (typeof DOMParser === "undefined") return html;
    const doc = new DOMParser().parseFromString(html, "text/html");
    const zone = Array.from(doc.querySelectorAll("[data-mike-zone-id]"))
        .find((element) => element.getAttribute("data-mike-zone-id") === zoneId);
    if (!zone) return html;
    mutate(zone);
    return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

function HtmlVariableReportPanel({
    report,
    onRemoveZone,
    onUpdateZone,
}: {
    report: HtmlVariableReportValue;
    onRemoveZone?: (zoneId: string) => void;
    onUpdateZone?: (zoneId: string, changes: { kind?: string; label?: string; required?: boolean }) => void;
}) {
    const zones = (report.zones ?? [])
        .map(normalizeTemplateZonePreview)
        .filter((zone): zone is MikeTemplateZonePreview => Boolean(zone));
    const textVariables = report.variables.escaped;
    const htmlVariables = report.variables.raw;
    const variableCount = textVariables.length + htmlVariables.length;

    return (
        <div className="mt-3 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-300">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <p className="font-semibold text-gray-900 dark:text-neutral-100">
                        {zones.length
                            ? `${zones.length} zone(s) Canvas detectee(s)`
                            : variableCount
                            ? `${variableCount} variable(s) Mike detectee(s)`
                            : "Aucune zone ou variable Mike detectee"}
                    </p>
                    <p className="mt-0.5 text-[11px] text-gray-500 dark:text-neutral-500">
                        Lecture backend identique a la configuration de sortie HTML Canvas.
                    </p>
                </div>
                {zones.length > 0 && (
                    <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 dark:border-emerald-300/30 dark:bg-emerald-400/10 dark:text-emerald-100">
                        Zones neutres
                    </span>
                )}
            </div>

            {zones.length > 0 && (
                <div className="space-y-2">
                    {zones.map((zone) => (
                        <div key={zone.id} className="rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="font-semibold text-gray-900 dark:text-neutral-100">
                                        {zone.id}
                                        {zone.label && <span className="font-normal text-gray-400"> - {zone.label}</span>}
                                    </p>
                                    {zone.preview && (
                                        <p className="mt-1 line-clamp-2 text-[11px] text-gray-500 dark:text-neutral-500">
                                            {zone.preview}
                                        </p>
                                    )}
                                </div>
                                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                                    <span className="rounded-full border border-gray-200 px-2 py-0.5 text-[10px] uppercase tracking-[0.08em] text-gray-500 dark:border-white/10 dark:text-neutral-400">
                                        {zone.kind || "html"}
                                    </span>
                                    <span className={`rounded-full border px-2 py-0.5 text-[10px] ${
                                        zone.required === false
                                            ? "border-gray-200 text-gray-500 dark:border-white/10 dark:text-neutral-400"
                                            : "border-emerald-200 text-emerald-700 dark:border-emerald-300/30 dark:text-emerald-200"
                                    }`}>
                                        {zone.required === false ? "optionnelle" : "obligatoire"}
                                    </span>
                                </div>
                            </div>
                            {(onRemoveZone || onUpdateZone) && (
                                <div className="mt-3 grid gap-2">
                                    <div className="grid gap-2 sm:grid-cols-[0.8fr_1fr]">
                                        <label className="space-y-1">
                                            <span className="text-[11px] text-gray-500 dark:text-neutral-500">Type</span>
                                            <select
                                                value={zone.kind || "html"}
                                                onChange={(event) => onUpdateZone?.(zone.id, { kind: event.target.value })}
                                                className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-100"
                                            >
                                                {MIKE_ZONE_KIND_OPTIONS.map((kind) => (
                                                    <option key={kind} value={kind}>{kind}</option>
                                                ))}
                                            </select>
                                        </label>
                                        <label className="space-y-1">
                                            <span className="text-[11px] text-gray-500 dark:text-neutral-500">Label</span>
                                            <input
                                                value={zone.label || ""}
                                                onChange={(event) => onUpdateZone?.(zone.id, { label: event.target.value })}
                                                className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-100"
                                            />
                                        </label>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <label className="flex items-center gap-2 text-[11px] text-gray-600 dark:text-neutral-400">
                                            <input
                                                type="checkbox"
                                                checked={zone.required !== false}
                                                onChange={(event) => onUpdateZone?.(zone.id, { required: event.target.checked })}
                                            />
                                            Zone obligatoire
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => onRemoveZone?.(zone.id)}
                                            className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-200"
                                        >
                                            Supprimer la zone
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {variableCount > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border border-gray-200 bg-white p-2 dark:border-white/10 dark:bg-[#181817]">
                        <p className="text-[11px] font-semibold text-gray-800 dark:text-neutral-100">Variables texte</p>
                        <p className="mt-1 text-[11px] text-gray-500 dark:text-neutral-500">
                            {textVariables.join(", ") || "aucune"}
                        </p>
                    </div>
                    <div className="rounded-lg border border-gray-200 bg-white p-2 dark:border-white/10 dark:bg-[#181817]">
                        <p className="text-[11px] font-semibold text-gray-800 dark:text-neutral-100">Variables HTML</p>
                        <p className="mt-1 text-[11px] text-gray-500 dark:text-neutral-500">
                            {htmlVariables.join(", ") || "aucune"}
                        </p>
                    </div>
                </div>
            )}

            {!report.is_standard && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800 dark:border-amber-300/30 dark:bg-amber-400/10 dark:text-amber-100">
                    Variables ou types non standards : {report.unknown_variables.join(", ") || "zones a verifier"}
                </div>
            )}
        </div>
    );
}

export function AtelierPage() {
    const [mode, setMode] = useState<AtelierMode>("image");
    const [outputFormat, setOutputFormat] = useState<AtelierOutputFormat>("a4");
    const [imagePresetId, setImagePresetId] = useState("low");
    const [strongRandomization, setStrongRandomization] = useState(true);
    const [generationCount, setGenerationCount] = useState(0);
    const [stylePrompt, setStylePrompt] = useState(DEFAULT_STYLE_PROMPT);
    const [styleNotes, setStyleNotes] = useState("");
    const [generatedBrief, setGeneratedBrief] = useState(
        "Aucun test lance. Choisis un mode puis genere une direction de style.",
    );
    const [moodboardImages, setMoodboardImages] = useState<AtelierMoodboardImage[]>([]);
    const [selectedMoodboardId, setSelectedMoodboardId] = useState("");
    const [expandedMoodboard, setExpandedMoodboard] = useState<AtelierMoodboardImage | null>(null);
    const [isGenerating, setIsGenerating] = useState(false);
    const [isOptimizingPrompt, setIsOptimizingPrompt] = useState(false);
    const [promptOptimizerModel, setPromptOptimizerModel] = useState("__default");
    const [isReconstructingHtml, setIsReconstructingHtml] = useState(false);
    const [reconstructingMoodboardIds, setReconstructingMoodboardIds] = useState<string[]>([]);
    const [generationError, setGenerationError] = useState("");
    const [generatedHtmlByMoodboard, setGeneratedHtmlByMoodboard] = useState<Record<string, string>>({});
    const [docwowHtmlByMoodboard, setDocwowHtmlByMoodboard] = useState<Record<string, string>>({});
    const [directHtmlPreview, setDirectHtmlPreview] = useState("");
    const [directDocwowHtmlPreview, setDirectDocwowHtmlPreview] = useState("");
    const [importedHtmlPreview, setImportedHtmlPreview] = useState("");
    const [pendingModifiedHtmlPreview, setPendingModifiedHtmlPreview] = useState("");
    const [importedHtmlFilename, setImportedHtmlFilename] = useState("");
    const [importedImageDataUrl, setImportedImageDataUrl] = useState("");
    const [importedImageFilename, setImportedImageFilename] = useState("");
    const [importedImageHtmlPreview, setImportedImageHtmlPreview] = useState("");
    const [imageHtmlInstruction, setImageHtmlInstruction] = useState("");
    const [showImportedImagePreview, setShowImportedImagePreview] = useState(false);
    const [showCanvasZonePreview, setShowCanvasZonePreview] = useState(false);
    const [htmlVariableReport, setHtmlVariableReport] = useState<HtmlVariableReport>(null);
    const [isCheckingHtmlVariables, setIsCheckingHtmlVariables] = useState(false);
    const [isTemplateizingHtml, setIsTemplateizingHtml] = useState(false);
    const [isEditingHtml, setIsEditingHtml] = useState(false);
    const [editHtmlPrompt, setEditHtmlPrompt] = useState("");
    const [preserveHtmlVariables, setPreserveHtmlVariables] = useState(true);
    const [selectedDocumentFont, setSelectedDocumentFont] = useState<DocumentFontId>("latex");
    const [isApplyingDocumentFont, setIsApplyingDocumentFont] = useState(false);
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [isModifyInspectorOpen, setIsModifyInspectorOpen] = useState(false);
    const [projects, setProjects] = useState<MikeProject[]>([]);
    const [selectedProjectId, setSelectedProjectId] = useState("");
    const [projectHtmlTemplates, setProjectHtmlTemplates] = useState<HtmlTemplateDocument[]>([]);
    const [selectedLibraryTemplateId, setSelectedLibraryTemplateId] = useState("");
    const [isLoadingProjectHtmlTemplates, setIsLoadingProjectHtmlTemplates] = useState(false);
    const [isSavingTemplate, setIsSavingTemplate] = useState(false);
    const reconstructingMoodboardIdsRef = useRef(new Set<string>());

    const selectedMoodboard = useMemo(
        () => moodboardImages.find((image) => image.id === selectedMoodboardId) ?? null,
        [moodboardImages, selectedMoodboardId],
    );

    const previewDirectionId =
        mode === "html" || mode === "edit_html"
            ? "html"
            : mode === "direct"
            ? "direct"
            : selectedMoodboard?.direction_id ?? selectedMoodboard?.id ?? "neutral";

    const generatedHtmlPreview =
        mode === "html" || mode === "edit_html"
            ? pendingModifiedHtmlPreview || importedHtmlPreview
            : mode === "image_html"
            ? pendingModifiedHtmlPreview || importedImageHtmlPreview
            : mode === "direct"
            ? directHtmlPreview
            : selectedMoodboardId ? generatedHtmlByMoodboard[selectedMoodboardId] ?? "" : "";
    const docwowPreviewHtml =
        mode === "direct"
            ? directDocwowHtmlPreview
            : selectedMoodboardId ? docwowHtmlByMoodboard[selectedMoodboardId] ?? "" : "";
    const currentPreviewHtml = docwowPreviewHtml || generatedHtmlPreview;
    const previewHasMikeZones = currentPreviewHtml ? htmlHasMikeZones(currentPreviewHtml) : false;
    const previewHasMikeVariables = currentPreviewHtml ? htmlHasMikeVariables(currentPreviewHtml) : false;
    const visibleZonePreviewHtml = showCanvasZonePreview && currentPreviewHtml
        ? htmlWithVisibleMikeZones(currentPreviewHtml)
        : currentPreviewHtml;
    const modifyInspectorPreviewHtml = htmlVariableReport?.has_mike_zones
        ? htmlWithVisibleMikeZones(currentPreviewHtml)
        : currentPreviewHtml;

    const styleTitle =
        mode === "html" || mode === "edit_html"
            ? importedHtmlFilename.replace(/\.html$/i, "") || "HTML importe"
            : mode === "image_html"
            ? importedImageFilename.replace(/\.[^.]+$/i, "") || "Image importee"
            : mode === "image"
            ? selectedMoodboard?.label ?? "Moodboard selectionne"
            : stylePrompt.trim().slice(0, 90) || "Style direct";
    const selectedMoodboardHasHtml = selectedMoodboardId
        ? Boolean(generatedHtmlByMoodboard[selectedMoodboardId] || docwowHtmlByMoodboard[selectedMoodboardId])
        : false;
    const selectedMoodboardIsReconstructing = selectedMoodboardId
        ? reconstructingMoodboardIds.includes(selectedMoodboardId)
        : false;

    useEffect(() => {
        let cancelled = false;
        void listProjects()
            .then((items) => {
                if (cancelled) return;
                setProjects(items);
                setSelectedProjectId((current) => current || items[0]?.id || "");
            })
            .catch(() => {
                if (!cancelled) setProjects([]);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (!selectedProjectId) {
            setProjectHtmlTemplates([]);
            setSelectedLibraryTemplateId("");
            return;
        }
        let cancelled = false;
        setIsLoadingProjectHtmlTemplates(true);
        void listProjectHtmlTemplates(selectedProjectId)
            .then((items) => {
                if (cancelled) return;
                setProjectHtmlTemplates(items);
                setSelectedLibraryTemplateId((current) => current && items.some((item) => item.id === current) ? current : items[0]?.id || "");
            })
            .catch(() => {
                if (!cancelled) {
                    setProjectHtmlTemplates([]);
                    setSelectedLibraryTemplateId("");
                }
            })
            .finally(() => {
                if (!cancelled) setIsLoadingProjectHtmlTemplates(false);
            });
        return () => {
            cancelled = true;
        };
    }, [selectedProjectId]);

    async function runStyleExperiment() {
        setGenerationError("");
        setGenerationCount((count) => count + 1);
        if (mode === "direct") {
            setMoodboardImages([]);
            setSelectedMoodboardId("");
            setDirectDocwowHtmlPreview("");
            setDirectHtmlPreview(buildAtelierPreviewHtml("direct", stylePrompt.trim() || "Style direct"));
            setGeneratedBrief(
                "Mode sans image : preview HTML locale restauree. Pas d'appel GPT pour ce mode tant qu'on n'a pas un meilleur generateur visuel.",
            );
            return;
        }
        if (mode === "html") {
            setGeneratedBrief(
                importedHtmlPreview
                    ? "HTML charge : tu peux l'enregistrer dans le projet. Mike ajoutera les variables Canvas au stockage."
                    : "Importe un fichier .html pour le transformer en template Canvas.",
            );
            return;
        }
        if (mode === "edit_html") {
            setGeneratedBrief(
                importedHtmlPreview
                    ? "HTML charge : ecris une consigne puis clique sur Modifier HTML."
                    : "Importe un fichier .html a modifier avec un prompt.",
            );
            return;
        }
        setIsGenerating(true);
        setGeneratedBrief("Generation OpenAI Images en cours : creation de 3 directions visuelles de template DOCX...");
        try {
            const preset = IMAGE_PRESETS.find((item) => item.id === imagePresetId) ?? IMAGE_PRESETS[0];
            const result = await generateAtelierStyleMoodboard({
                prompt: stylePrompt,
                notes: styleNotes,
                count: 3,
                image_model: preset.model,
                image_quality: preset.quality,
                output_format: outputFormat,
                strong_randomization: strongRandomization,
            });
            setMoodboardImages(result.images);
            setSelectedMoodboardId("");
            setGeneratedHtmlByMoodboard({});
            setDocwowHtmlByMoodboard({});
            setGeneratedBrief(
                `Mode image : ${result.images.length} moodboard(s) genere(s) avec ${preset.label}. Aucun DOCX n'a ete genere : choisis A, B ou C pour changer la preview.`,
            );
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
            setGeneratedBrief("La generation image a echoue. Verifie la cle OpenAI et les logs backend.");
        } finally {
            setIsGenerating(false);
        }
    }

    function resetExperiment() {
        setStylePrompt(DEFAULT_STYLE_PROMPT);
        setStyleNotes("");
        setGeneratedBrief("Aucun test lance. Choisis un mode puis genere une direction de style.");
        setGenerationCount(0);
        setMoodboardImages([]);
        setSelectedMoodboardId("");
        setExpandedMoodboard(null);
        setGenerationError("");
        setGeneratedHtmlByMoodboard({});
        setDocwowHtmlByMoodboard({});
        reconstructingMoodboardIdsRef.current.clear();
        setReconstructingMoodboardIds([]);
        setDirectHtmlPreview("");
        setDirectDocwowHtmlPreview("");
        setImportedHtmlPreview("");
        setPendingModifiedHtmlPreview("");
        setImportedHtmlFilename("");
        setImportedImageDataUrl("");
        setImportedImageFilename("");
        setImportedImageHtmlPreview("");
        setImageHtmlInstruction("");
        setShowImportedImagePreview(false);
        setShowCanvasZonePreview(false);
        setHtmlVariableReport(null);
        setEditHtmlPrompt("");
        setPreserveHtmlVariables(true);
        setSelectedDocumentFont("latex");
    }

    async function importImageFile(file: File | null) {
        setGenerationError("");
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            setGenerationError("Choisis un fichier image.");
            return;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? ""));
            reader.onerror = () => reject(reader.error ?? new Error("Lecture image impossible."));
            reader.readAsDataURL(file);
        });
        setMode("image_html");
        setMoodboardImages([]);
        setSelectedMoodboardId("");
        setDirectHtmlPreview("");
        setDirectDocwowHtmlPreview("");
        setImportedImageFilename(file.name);
        setImportedImageDataUrl(dataUrl);
        setImportedImageHtmlPreview("");
        setShowImportedImagePreview(false);
        setShowCanvasZonePreview(false);
        setGeneratedBrief(`${file.name} charge. Clique sur "Transformer l'image en HTML" pour reconstruire le template.`);
    }

    async function handleImagePaste(event: React.ClipboardEvent<HTMLDivElement>) {
        setGenerationError("");
        const items = Array.from(event.clipboardData.items);
        const imageItem = items.find((item) => item.type.startsWith("image/"));
        if (!imageItem) {
            setGenerationError("Aucune image detectee dans ce collage.");
            return;
        }
        const file = imageItem.getAsFile();
        if (!file) {
            setGenerationError("Impossible de recuperer l'image collee.");
            return;
        }
        event.preventDefault();
        await importImageFile(new File([file], file.name || "clipboard-image.png", { type: file.type || "image/png" }));
        setGeneratedBrief("Image collee via Ctrl+V. Clique sur \"Transformer l'image en HTML\".");
    }

    async function generateHtmlFromImportedImage() {
        if (!importedImageDataUrl) return;
        setGenerationError("");
        setIsReconstructingHtml(true);
        setShowImportedImagePreview(false);
        setShowCanvasZonePreview(false);
        setGeneratedBrief("Analyse de l'image importee et reconstruction HTML en cours...");
        try {
            const result = await generateAtelierDocwowHtmlFromImage({
                selected_image_data_url: importedImageDataUrl,
                prompt: imageHtmlInstruction.trim(),
                notes: "",
                direction_title: importedImageFilename || "Image importee",
                moodboard_prompt: undefined,
                output_format: outputFormat,
                add_variables: false,
            });
            setImportedImageHtmlPreview(result.html);
            setPendingModifiedHtmlPreview("");
            setHtmlVariableReport(null);
            setGeneratedBrief("Image transformee en HTML brut. Verifie la preview, puis clique sur Ajouter variables Canvas.");
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsReconstructingHtml(false);
        }
    }

    async function importHtmlFile(file: File | null) {
        setGenerationError("");
        if (!file) return;
        if (!file.name.toLowerCase().endsWith(".html")) {
            setGenerationError("Choisis un fichier .html.");
            return;
        }
        const html = await file.text();
        setMode(mode === "edit_html" ? "edit_html" : "html");
        setMoodboardImages([]);
        setSelectedMoodboardId("");
        setDirectHtmlPreview("");
        setDirectDocwowHtmlPreview("");
        setImportedHtmlFilename(file.name);
        setImportedHtmlPreview(html);
        setPendingModifiedHtmlPreview("");
        setHtmlVariableReport(null);
        setGeneratedBrief(`${file.name} charge en preview brute. Clique sur "Check variables" pour inspecter, puis "Ajouter variables" pour le transformer en template Canvas.`);
    }

    function loadHtmlTemplateFromLibrary(templateId = selectedLibraryTemplateId) {
        setGenerationError("");
        const template = projectHtmlTemplates.find((item) => item.id === templateId);
        if (!template) {
            setGenerationError("Selectionne un template HTML dans la bibliotheque du projet.");
            return;
        }
        if (!template.html_preview?.trim()) {
            setGenerationError("Ce template n'a pas de preview HTML lisible.");
            return;
        }
        setImportedHtmlFilename(template.filename);
        setImportedHtmlPreview(template.html_preview);
        setPendingModifiedHtmlPreview("");
        setHtmlVariableReport({
            variables: template.variables ?? { escaped: [], raw: [] },
            zones: template.zones ?? [],
            has_mike_zones: Boolean(template.zones?.length),
            has_mike_variables: Boolean(template.variables?.escaped?.length || template.variables?.raw?.length),
            unknown_variables: [],
            is_standard: true,
        });
        setGeneratedBrief(`Template charge depuis la bibliotheque : ${template.filename}.`);
    }

    async function editImportedHtml() {
        if (!importedHtmlPreview || !editHtmlPrompt.trim()) return;
        setGenerationError("");
        setIsEditingHtml(true);
        setGeneratedBrief(
            preserveHtmlVariables
                ? "Modification HTML en cours avec conservation des variables/zones Mike..."
                : "Modification HTML en cours. Les variables/zones peuvent etre modifiees.",
        );
        try {
            const result = await editAtelierHtml({
                html: importedHtmlPreview,
                prompt: editHtmlPrompt,
                preserve_variables: preserveHtmlVariables,
                output_format: outputFormat,
            });
            setPendingModifiedHtmlPreview(result.html);
            const report = await checkAtelierHtmlTemplate({ html: result.html });
            setHtmlVariableReport(report);
            setGeneratedBrief(
                preserveHtmlVariables
                    ? "Modification previsualisee, variables/zones Mike conservees. Clique sur Ecraser pour remplacer l'HTML charge."
                    : "Modification previsualisee. Clique sur Ecraser pour remplacer l'HTML charge.",
            );
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsEditingHtml(false);
        }
    }

    async function addVariablesToImportedImageHtml() {
        const html = pendingModifiedHtmlPreview || importedImageHtmlPreview;
        if (!html || !importedImageDataUrl) return;
        setGenerationError("");
        setIsTemplateizingHtml(true);
        setGeneratedBrief("Ajout des zones Canvas depuis l'image source et le HTML genere...");
        try {
            const templated = await templateizeAtelierHtml({
                html,
                source: "image",
                image_data_url: importedImageDataUrl,
            });
            setImportedImageHtmlPreview(templated.html);
            setPendingModifiedHtmlPreview("");
            const report = await checkAtelierHtmlTemplate({ html: templated.html });
            setHtmlVariableReport(report);
            const zoneCount = report.zones?.length ?? 0;
            setShowCanvasZonePreview(zoneCount > 0);
            setGeneratedBrief(
                zoneCount
                    ? `Variables ajoutees : ${zoneCount} zone(s) Canvas detectee(s). Verifie avant sauvegarde.`
                    : "Variables ajoutees, mais aucune zone Canvas fiable n'a ete detectee.",
            );
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsTemplateizingHtml(false);
        }
    }

    async function applyDocumentFont() {
        const sourceHtml = pendingModifiedHtmlPreview || importedHtmlPreview;
        if (!sourceHtml) {
            setGenerationError("Charge d'abord un HTML a modifier.");
            return;
        }
        setGenerationError("");
        setIsApplyingDocumentFont(true);
        try {
            const result = await applyAtelierDocumentFont({
                html: sourceHtml,
                font: selectedDocumentFont,
            });
            setPendingModifiedHtmlPreview(result.html);
            const label = DOCUMENT_FONT_OPTIONS.find((font) => font.id === selectedDocumentFont)?.label ?? selectedDocumentFont;
            setGeneratedBrief(`Police previsualisee : ${label}. Clique sur Ecraser pour remplacer l'HTML charge.`);
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : "Impossible de changer la police du document.");
        } finally {
            setIsApplyingDocumentFont(false);
        }
    }

    function overwriteImportedHtmlWithPending() {
        if (!pendingModifiedHtmlPreview) return;
        setImportedHtmlPreview(pendingModifiedHtmlPreview);
        setPendingModifiedHtmlPreview("");
        setGeneratedBrief("HTML charge remplace par la version previsualisee.");
    }

    function discardPendingModifiedHtml() {
        if (!pendingModifiedHtmlPreview) return;
        setPendingModifiedHtmlPreview("");
        setGeneratedBrief("Modification en attente annulee. Preview revenue a l'HTML charge.");
    }

    async function checkImportedHtmlVariables() {
        const html = pendingModifiedHtmlPreview || importedHtmlPreview || generatedHtmlPreview;
        if (!html) return;
        setGenerationError("");
        setIsCheckingHtmlVariables(true);
        try {
            const report = await checkAtelierHtmlTemplate({ html });
            setHtmlVariableReport(report);
            const count = report.variables.escaped.length + report.variables.raw.length;
            const zoneCount = report.zones?.length ?? 0;
            setGeneratedBrief(
                report.has_mike_zones
                    ? `Check backend : ${zoneCount} zone(s) Canvas neutre(s) detectee(s).`
                    : report.has_mike_variables
                    ? `Check backend : ${count} variable(s) Mike detectee(s). ${report.is_standard ? "Toutes sont standards." : `Variables non standards : ${report.unknown_variables.join(", ")}.`}`
                    : "Check backend : aucune variable Mike detectee dans ce HTML.",
            );
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsCheckingHtmlVariables(false);
        }
    }

    async function refreshHtmlVariableReport(html: string, brief: string) {
        setPendingModifiedHtmlPreview(html);
        try {
            const report = await checkAtelierHtmlTemplate({ html });
            setHtmlVariableReport(report);
            setShowCanvasZonePreview(Boolean(report.has_mike_zones));
        } catch {
            setHtmlVariableReport(null);
            setShowCanvasZonePreview(false);
        }
        setGeneratedBrief(brief);
    }

    async function updateDetectedHtmlZone(zoneId: string, changes: { kind?: string; label?: string; required?: boolean }) {
        const html = pendingModifiedHtmlPreview || importedHtmlPreview || generatedHtmlPreview;
        if (!html) return;
        const nextHtml = mutateHtmlZone(html, zoneId, (element) => {
            if (changes.kind) element.setAttribute("data-mike-zone-kind", changes.kind);
            if (typeof changes.label === "string") element.setAttribute("data-mike-zone-label", changes.label);
            if (typeof changes.required === "boolean") {
                if (changes.required) element.removeAttribute("data-mike-zone-required");
                else element.setAttribute("data-mike-zone-required", "false");
            }
        });
        await refreshHtmlVariableReport(nextHtml, `Zone ${zoneId} mise a jour en preview. Clique sur Ecraser pour appliquer.`);
    }

    async function removeDetectedHtmlZone(zoneId: string) {
        const html = pendingModifiedHtmlPreview || importedHtmlPreview || generatedHtmlPreview;
        if (!html) return;
        const nextHtml = mutateHtmlZone(html, zoneId, (element) => {
            element.remove();
        });
        await refreshHtmlVariableReport(nextHtml, `Zone ${zoneId} supprimee en preview. Clique sur Ecraser pour appliquer.`);
    }

    async function addVariablesToImportedHtml() {
        const html = importedHtmlPreview;
        if (!html) return;
        setGenerationError("");
        setIsTemplateizingHtml(true);
        setGeneratedBrief("Transformation HTML existant : passe planification puis reecriture avec variables standards Mike...");
        try {
            const templated = await templateizeAtelierHtml({ html, source: "html" });
            setImportedHtmlPreview(templated.html);
            const report = await checkAtelierHtmlTemplate({ html: templated.html });
            setHtmlVariableReport(report);
            const count = report.variables.escaped.length + report.variables.raw.length;
            const zoneCount = report.zones?.length ?? 0;
            setShowCanvasZonePreview(zoneCount > 0);
            setGeneratedBrief(`Zones ajoutees : ${zoneCount || count} slot(s) Canvas detecte(s). Tu peux sauvegarder ce template dans le projet.`);
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsTemplateizingHtml(false);
        }
    }

    async function optimizePrompt() {
        setGenerationError("");
        const currentPrompt = stylePrompt.trim();
        const currentNotes = styleNotes.trim();
        if (!currentPrompt && !currentNotes) {
            setGenerationError("Ecris une direction visuelle avant de lancer l'optimisation.");
            return;
        }
        setIsOptimizingPrompt(true);
        try {
            const result = await optimizeAtelierPrompt({
                prompt: currentPrompt,
                notes: currentNotes,
                target: "prompt",
                model: promptOptimizerModel === "__default" ? undefined : promptOptimizerModel,
            });
            setStylePrompt(result.prompt);
            setStyleNotes("");
            setGeneratedBrief(`Direction visuelle optimisee avec ${result.model}.`);
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsOptimizingPrompt(false);
        }
    }

    async function saveHtmlTemplateToProject() {
        const html = docwowPreviewHtml || generatedHtmlPreview;
        if (!html || !selectedProjectId) return;
        setGenerationError("");
        setIsSavingTemplate(true);
        try {
            const hasZones = htmlHasMikeZones(html);
            if ((mode === "html" || mode === "image_html" || mode === "edit_html") && !hasZones && !htmlHasMikeVariables(html)) {
                throw new Error("Ce HTML n'a pas encore de zones Mike. Clique d'abord sur \"Ajouter variables Canvas\".");
            }
            const needsNeutralZones = !hasZones;
            const templateHtml = !needsNeutralZones
                ? html
                : (await templateizeAtelierHtml({
                    html,
                    source: mode === "html" || mode === "edit_html" ? "html" : mode === "image" || mode === "image_html" ? "image" : "prompt",
                    image_data_url: mode === "image_html" ? importedImageDataUrl : mode === "image" ? selectedMoodboard?.data_url : undefined,
                })).html;
            if (!htmlHasMikeZones(templateHtml)) {
                throw new Error("La transformation n'a pas produit de zones neutres. Clique sur \"Ajouter variables Canvas\", verifie les zones, puis reenregistre.");
            }
            const label = mode === "image"
                ? selectedMoodboard?.title ?? selectedMoodboard?.label ?? "Moodboard"
                : mode === "html" || mode === "edit_html"
                  ? importedHtmlFilename.replace(/\.html$/i, "") || "HTML"
                : "Direct";
            const filename = safeHtmlTemplateFilename(`template-html-${label}`);
            const doc = await saveProjectHtmlTemplate(selectedProjectId, { filename, html: templateHtml });
            const project = projects.find((item) => item.id === selectedProjectId);
            const suffix = needsNeutralZones
                ? "Zones Canvas neutres ajoutees automatiquement."
                : "Zones Canvas existantes conservees.";
            setGeneratedBrief(`Template HTML enregistre dans ${project?.name ?? "le projet"} : ${doc.filename}. ${suffix}`);
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsSavingTemplate(false);
        }
    }

    async function reconstructHtmlFromMoodboard(image: AtelierMoodboardImage) {
        setGenerationError("");
        const cachedHtml = generatedHtmlByMoodboard[image.id] ?? docwowHtmlByMoodboard[image.id] ?? "";
        if (cachedHtml) {
            setGeneratedBrief(`${image.label} selectionne : preview HTML deja reconstruite, reprise depuis le cache Atelier.`);
            return;
        }
        if (reconstructingMoodboardIdsRef.current.has(image.id)) {
            setGeneratedBrief(`${image.label} est deja en reconstruction. Je garde la premiere generation en cours.`);
            return;
        }
        reconstructingMoodboardIdsRef.current.add(image.id);
        setReconstructingMoodboardIds(Array.from(reconstructingMoodboardIdsRef.current));
        setIsReconstructingHtml(true);
            setGeneratedBrief(`${image.label} : generation HTML lancee. Reconstruction Word-compatible depuis l'image en cours...`);
        try {
            const result = await generateAtelierDocwowHtmlFromImage({
                selected_image_data_url: image.data_url,
                prompt: stylePrompt,
                notes: styleNotes,
                direction_title: image.title ?? image.label,
                moodboard_prompt: image.revised_prompt ?? undefined,
                output_format: outputFormat,
            });
            setGeneratedHtmlByMoodboard((current) => ({
                ...current,
                [image.id]: result.html,
            }));
            setGeneratedBrief(`${image.label} reconstruit : la preview HTML vient de l'image. Tu peux maintenant l'enregistrer dans le projet.`);
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
            setGeneratedBrief(`${image.label} : la reconstruction image -> HTML a echoue.`);
        } finally {
            reconstructingMoodboardIdsRef.current.delete(image.id);
            setReconstructingMoodboardIds(Array.from(reconstructingMoodboardIdsRef.current));
            setIsReconstructingHtml(false);
        }
    }

    function renderPreviewDocument() {
        const directionId = previewDirectionId;
        const baseClass = "mx-auto min-h-[660px] max-w-[680px] px-10 py-9 shadow-sm";
        const fixedStyle = { backgroundColor: "#ffffff", color: "#111827" };

        if (directionId === "neutral") {
            return (
                <article className={`${baseClass} font-serif text-[14px] leading-6`} style={fixedStyle}>
                    <div className="flex min-h-[560px] flex-col items-center justify-center text-center">
                        <p className="text-xs uppercase tracking-[0.24em] text-gray-400">Preview neutre</p>
                        <h1 className="mt-4 text-2xl font-bold">Selectionne un moodboard</h1>
                        <p className="mt-3 max-w-sm text-sm text-gray-500">
                            La generation image produit seulement les cartes A/B/C. La structure DOCX apparait ici quand tu choisis une direction.
                        </p>
                    </div>
                </article>
            );
        }

        if (directionId === "direct" && !generatedHtmlPreview && !docwowPreviewHtml) {
            return (
                <article className={`${baseClass} font-serif text-[14px] leading-6`} style={fixedStyle}>
                    <div className="flex min-h-[560px] flex-col items-center justify-center text-center">
                        <p className="text-xs uppercase tracking-[0.24em] text-gray-400">Mode direct</p>
                        <h1 className="mt-4 text-2xl font-bold">Clique sur Generer style direct</h1>
                        <p className="mt-3 max-w-sm text-sm text-gray-500">
                            Le prompt sera transforme en HTML de preview sans utiliser de moodboard image.
                        </p>
                    </div>
                </article>
            );
        }

        if (directionId === "html" && !generatedHtmlPreview) {
            return (
                <article className={`${baseClass} font-serif text-[14px] leading-6`} style={fixedStyle}>
                    <div className="flex min-h-[560px] flex-col items-center justify-center text-center">
                        <p className="text-xs uppercase tracking-[0.24em] text-gray-400">HTML existant</p>
                        <h1 className="mt-4 text-2xl font-bold">Importe un fichier HTML</h1>
                        <p className="mt-3 max-w-sm text-sm text-gray-500">
                            Il apparaitra ici, puis l'enregistrement projet ajoutera les variables Canvas.
                        </p>
                    </div>
                </article>
            );
        }

        return (
            <article className={`${baseClass} font-serif text-[14px] leading-6`} style={fixedStyle}>
                <div className="flex min-h-[560px] flex-col items-center justify-center text-center">
                        <p className="text-xs uppercase tracking-[0.24em] text-gray-400">
                            {selectedMoodboardIsReconstructing ? "Generation HTML en cours" : "Moodboard selectionne"}
                        </p>
                        <h1 className="mt-4 text-2xl font-bold">
                            {selectedMoodboardIsReconstructing ? "HTML depuis l'image" : "Confirme la generation HTML"}
                        </h1>
                        <p className="mt-3 max-w-sm text-sm text-gray-500">
                            {selectedMoodboardIsReconstructing
                                ? "La reconstruction analyse le moodboard et cree un template A4. Attends la fin de la generation."
                                : "Le clic sur un moodboard ne consomme plus d'appel. Lance la generation HTML avec le bouton au-dessus des moodboards."}
                        </p>
                    </div>
                </article>
        );
    }

    return (
        <main className="h-full overflow-y-auto bg-white px-4 py-5 text-gray-950 dark:bg-[#1b1b1a] dark:text-neutral-100 md:px-8">
            <div className="mx-auto flex max-w-[96rem] flex-col gap-4">
                <header className="flex items-start justify-between gap-4 border-b border-gray-100 pb-4 dark:border-white/10">
                    <div>
                        <p className="mb-1 inline-flex items-center gap-2 text-xs font-medium text-gray-400 dark:text-neutral-500">
                            <FlaskConicalMini /> Atelier temporaire
                        </p>
                        <h1 className="font-serif text-3xl font-medium">Atelier</h1>
                        <p className="mt-1 max-w-2xl text-sm text-gray-500 dark:text-neutral-400">
                            CrÃ©er, modifier et sauvegarder des templates HTML visuels pour Canvas.
                        </p>
                    </div>
                </header>

                <section className="grid min-h-0 gap-5 xl:grid-cols-[minmax(340px,0.72fr)_minmax(680px,1.28fr)]">
                    <div className="space-y-3">
                        <div className="rounded-lg border border-gray-100 bg-white p-3 dark:border-white/10 dark:bg-[#1f1f1e]">
                            <div className="mb-3 flex items-center gap-2">
                                <WandSparkles className="h-4 w-4 text-gray-500" />
                                <h2 className="text-sm font-semibold">CrÃ©er un template</h2>
                            </div>
                            <div className="grid grid-cols-3 rounded-lg border border-gray-100 bg-gray-50 p-1 text-xs dark:border-white/10 dark:bg-white/[0.04]">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMode("image");
                                        setMoodboardImages([]);
                                        setSelectedMoodboardId("");
                                        setDirectHtmlPreview("");
                                        setDirectDocwowHtmlPreview("");
                                        setGeneratedBrief("DÃ©cris une direction puis gÃ©nÃ¨re des moodboards.");
                                    }}
                                    className={`rounded-md px-2.5 py-2 font-medium transition ${mode === "image" || mode === "direct" ? "bg-white text-gray-950 shadow-sm dark:bg-neutral-100 dark:text-neutral-950" : "text-gray-500 hover:text-gray-900 dark:text-neutral-400 dark:hover:text-neutral-100"}`}
                                >
                                    Prompt
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMode("image_html");
                                        setMoodboardImages([]);
                                        setSelectedMoodboardId("");
                                        setDirectHtmlPreview("");
                                        setDirectDocwowHtmlPreview("");
                                        setGeneratedBrief("Importe ou colle une image puis transforme-la en HTML.");
                                    }}
                                    className={`rounded-md px-2.5 py-2 font-medium transition ${mode === "image_html" ? "bg-white text-gray-950 shadow-sm dark:bg-neutral-100 dark:text-neutral-950" : "text-gray-500 hover:text-gray-900 dark:text-neutral-400 dark:hover:text-neutral-100"}`}
                                >
                                    Image
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMode("edit_html");
                                        setMoodboardImages([]);
                                        setSelectedMoodboardId("");
                                        setDirectHtmlPreview("");
                                        setDirectDocwowHtmlPreview("");
                                        setGeneratedBrief("Charge un HTML puis demande une modification.");
                                    }}
                                    className={`rounded-md px-2.5 py-2 font-medium transition ${mode === "edit_html" || mode === "html" ? "bg-white text-gray-950 shadow-sm dark:bg-neutral-100 dark:text-neutral-950" : "text-gray-500 hover:text-gray-900 dark:text-neutral-400 dark:hover:text-neutral-100"}`}
                                >
                                    Modifier
                                </button>
                            </div>
                            {(mode === "image" || mode === "direct") && (
                                <div className="mt-3">
                                    <div className="mb-2 flex items-center justify-between gap-2">
                                        <label className="text-xs font-semibold text-gray-700 dark:text-neutral-200">
                                            Direction
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => void optimizePrompt()}
                                            disabled={isOptimizingPrompt || !stylePrompt.trim()}
                                            className="rounded-md border border-gray-200 px-2.5 py-1.5 text-[11px] font-medium text-gray-600 disabled:opacity-40 dark:border-white/10 dark:text-neutral-300"
                                        >
                                            {isOptimizingPrompt ? "..." : "Optimiser"}
                                        </button>
                                    </div>
                                    <textarea
                                        value={stylePrompt}
                                        onChange={(event) => setStylePrompt(event.target.value)}
                                        placeholder="Lettre de motivation, note cabinet, slide paysage, memo..."
                                        className="min-h-28 w-full resize-y rounded-md border border-gray-200 bg-white p-3 text-sm outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                    />
                                </div>
                            )}
                            {mode !== "image_html" && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (mode === "edit_html") {
                                            setIsModifyInspectorOpen(true);
                                            return;
                                        }
                                        setAdvancedOpen((value) => !value);
                                    }}
                                    className="mt-3 w-full rounded-md border border-gray-100 px-3 py-2 text-left text-xs font-medium text-gray-500 hover:bg-gray-50 hover:text-gray-800 dark:border-white/10 dark:text-neutral-400 dark:hover:bg-white/[0.04] dark:hover:text-neutral-100"
                                >
                                    {mode === "edit_html" ? "Inspecter / choisir HTML" : advancedOpen ? "Masquer les options" : "+ d'options"}
                                </button>
                            )}
                            {mode !== "edit_html" && (
                            <div className={advancedOpen ? "mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]" : "hidden"}>
                                <p className="mb-2 text-xs font-semibold text-gray-700 dark:text-neutral-200">Format de sortie</p>
                                <div className="grid gap-2 sm:grid-cols-2">
                                    {OUTPUT_FORMATS.map((format) => (
                                        <button
                                            key={format.id}
                                            type="button"
                                            onClick={() => setOutputFormat(format.id)}
                                            className={`rounded-lg border px-3 py-2 text-left text-xs ${
                                                outputFormat === format.id
                                                    ? "border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-100"
                                                    : "border-gray-200 bg-white text-gray-600 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300"
                                            }`}
                                        >
                                            <span className="block font-semibold">{format.label}</span>
                                            <span className="mt-1 block opacity-70">{format.description}</span>
                                        </button>
                                    ))}
                                </div>
                                <div className="mt-3 flex flex-wrap gap-2 border-t border-gray-200 pt-3 dark:border-white/10">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setMode("direct");
                                            setMoodboardImages([]);
                                            setSelectedMoodboardId("");
                                            setDirectDocwowHtmlPreview("");
                                            setGeneratedBrief("Mode direct : preview HTML locale depuis la direction visuelle.");
                                        }}
                                        className="rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300"
                                    >
                                        Mode direct
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setMode("html");
                                            setMoodboardImages([]);
                                            setSelectedMoodboardId("");
                                            setDirectHtmlPreview("");
                                            setDirectDocwowHtmlPreview("");
                                            setGeneratedBrief("Mode HTML existant : importe ou charge un HTML puis ajoute les variables Canvas.");
                                        }}
                                        className="rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300"
                                    >
                                        Templateiser HTML
                                    </button>
                                </div>
                            </div>
                            )}
                            <div className="mt-3 flex flex-wrap gap-2">
                                {mode !== "html" && mode !== "image_html" && mode !== "edit_html" && (
                                    <button
                                        type="button"
                                        onClick={() => void runStyleExperiment()}
                                        disabled={isGenerating || !stylePrompt.trim()}
                                        className="flex-1 rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        {isGenerating ? "Generation..." : mode === "image" ? "Generer moodboards" : "Generer preview"}
                                    </button>
                                )}
                                {advancedOpen && (
                                    <button
                                        type="button"
                                        onClick={resetExperiment}
                                        className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                    >
                                        Reset
                                    </button>
                                )}
                            </div>
                            {advancedOpen && mode !== "html" && mode !== "image_html" && mode !== "edit_html" && (
                            <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                <div className="mb-2 flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">Optimisation GPT</p>
                                    <button
                                        type="button"
                                        onClick={() => void optimizePrompt()}
                                        disabled={isOptimizingPrompt || !stylePrompt.trim()}
                                        className="rounded-md bg-gray-900 px-2.5 py-1.5 text-[11px] font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        {isOptimizingPrompt ? "Optimisation..." : "Optimiser"}
                                    </button>
                                </div>
                                <div className="grid gap-2">
                                    <label className="text-[11px] font-medium text-gray-500 dark:text-neutral-400">
                                        Modele
                                        <select
                                            value={promptOptimizerModel}
                                            onChange={(event) => setPromptOptimizerModel(event.target.value)}
                                            className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-900 outline-hidden dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                        >
                                            {PROMPT_OPTIMIZER_MODELS.map((model) => (
                                                <option key={model.id} value={model.id}>
                                                    {model.label}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                </div>
                            </div>
                            )}
                            {advancedOpen && mode === "image" && (
                                <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200">
                                    <span>
                                        <span className="block font-semibold">Explorer fortement</span>
                                        <span className="block text-[11px] text-gray-400 dark:text-neutral-500">Force des familles de forme tres differentes.</span>
                                    </span>
                                    <input
                                        type="checkbox"
                                        checked={strongRandomization}
                                        onChange={(event) => setStrongRandomization(event.target.checked)}
                                    />
                                </label>
                            )}
                            {advancedOpen && mode === "image" && (
                                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                                    {IMAGE_PRESETS.map((preset) => (
                                        <button
                                            key={preset.id}
                                            type="button"
                                            onClick={() => setImagePresetId(preset.id)}
                                            className={`rounded-lg border px-3 py-2 text-left text-xs ${
                                                imagePresetId === preset.id
                                                    ? "border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-100"
                                                    : "border-gray-200 bg-white text-gray-600 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300"
                                            }`}
                                        >
                                            <span className="block font-semibold">{preset.label}</span>
                                            <span className="mt-1 block opacity-70">{preset.description}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                            {mode === "html" && (
                                <div className="mt-3 rounded-lg border border-dashed border-gray-300 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                    <label className="block text-xs font-medium text-gray-600 dark:text-neutral-300">
                                        Importer un HTML a templateiser
                                        <input
                                            type="file"
                                            accept=".html,text/html"
                                            onChange={(event) => void importHtmlFile(event.target.files?.[0] ?? null)}
                                            className="mt-2 block w-full text-xs text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-gray-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white dark:text-neutral-300 dark:file:bg-neutral-100 dark:file:text-neutral-950"
                                        />
                                    </label>
                                    <p className="mt-2 text-[11px] text-gray-500 dark:text-neutral-500">
                                        {importedHtmlFilename
                                            ? `Charge : ${importedHtmlFilename}`
                                            : "Le HTML sera conserve visuellement. Tu peux checker puis ajouter les variables Canvas explicitement."}
                                    </p>
                                    <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                        <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">Charger depuis la bibliotheque projet</p>
                                        <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                                            <select
                                                value={selectedProjectId}
                                                onChange={(event) => setSelectedProjectId(event.target.value)}
                                                className="rounded-md border border-gray-200 bg-white px-2 py-2 text-xs text-gray-900 outline-hidden dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                            >
                                                {projects.length ? projects.map((project) => (
                                                    <option key={project.id} value={project.id}>{project.name}</option>
                                                )) : <option value="">Aucun projet</option>}
                                            </select>
                                            <select
                                                value={selectedLibraryTemplateId}
                                                onChange={(event) => setSelectedLibraryTemplateId(event.target.value)}
                                                disabled={isLoadingProjectHtmlTemplates || !projectHtmlTemplates.length}
                                                className="rounded-md border border-gray-200 bg-white px-2 py-2 text-xs text-gray-900 outline-hidden disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                            >
                                                {projectHtmlTemplates.length ? projectHtmlTemplates.map((template) => (
                                                    <option key={template.id} value={template.id}>{template.filename}</option>
                                                )) : <option value="">{isLoadingProjectHtmlTemplates ? "Chargement..." : "Aucun HTML"}</option>}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={() => loadHtmlTemplateFromLibrary()}
                                                disabled={!selectedLibraryTemplateId}
                                                className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200"
                                            >
                                                Charger
                                            </button>
                                        </div>
                                    </div>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => void checkImportedHtmlVariables()}
                                            disabled={isCheckingHtmlVariables || !(pendingModifiedHtmlPreview || importedHtmlPreview || generatedHtmlPreview)}
                                            className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                        >
                                            {isCheckingHtmlVariables ? "Check..." : "Check variables backend"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void addVariablesToImportedHtml()}
                                            disabled={isTemplateizingHtml || !importedHtmlPreview}
                                            className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                        >
                                            {isTemplateizingHtml ? "Ajout..." : "Ajouter variables Canvas"}
                                        </button>
                                    </div>
                                    {htmlVariableReport && (
                                        <HtmlVariableReportPanel
                                            report={htmlVariableReport}
                                            onRemoveZone={(zoneId) => void removeDetectedHtmlZone(zoneId)}
                                            onUpdateZone={(zoneId, changes) => void updateDetectedHtmlZone(zoneId, changes)}
                                        />
                                    )}
                                </div>
                            )}
                            {mode === "edit_html" && (
                                <div className="mt-3 rounded-lg border border-dashed border-gray-300 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                    {!importedHtmlPreview ? (
                                        <div className="grid gap-3">
                                            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                                <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">Charger depuis la bibliotheque</p>
                                                <div className="mt-2 grid gap-2">
                                            <select
                                                value={selectedProjectId}
                                                onChange={(event) => setSelectedProjectId(event.target.value)}
                                                className="rounded-md border border-gray-200 bg-white px-2 py-2 text-xs text-gray-900 outline-hidden dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                            >
                                                {projects.length ? projects.map((project) => (
                                                    <option key={project.id} value={project.id}>{project.name}</option>
                                                )) : <option value="">Aucun projet</option>}
                                            </select>
                                            <select
                                                value={selectedLibraryTemplateId}
                                                onChange={(event) => setSelectedLibraryTemplateId(event.target.value)}
                                                disabled={isLoadingProjectHtmlTemplates || !projectHtmlTemplates.length}
                                                className="rounded-md border border-gray-200 bg-white px-2 py-2 text-xs text-gray-900 outline-hidden disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                            >
                                                {projectHtmlTemplates.length ? projectHtmlTemplates.map((template) => (
                                                    <option key={template.id} value={template.id}>{template.filename}</option>
                                                )) : <option value="">{isLoadingProjectHtmlTemplates ? "Chargement..." : "Aucun HTML"}</option>}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={() => loadHtmlTemplateFromLibrary()}
                                                disabled={!selectedLibraryTemplateId}
                                                className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                            >
                                                Charger
                                            </button>
                                                </div>
                                            </div>
                                            <label className="block text-xs font-medium text-gray-600 dark:text-neutral-300">
                                                Importer .html
                                                <input
                                                    type="file"
                                                    accept=".html,text/html"
                                                    onChange={(event) => void importHtmlFile(event.target.files?.[0] ?? null)}
                                                    className="mt-2 block w-full text-xs text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-gray-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white dark:text-neutral-300 dark:file:bg-neutral-100 dark:file:text-neutral-950"
                                                />
                                            </label>
                                        </div>
                                    ) : (
                                        <>
                                    <p className="text-[11px] text-gray-500 dark:text-neutral-500">
                                        {pendingModifiedHtmlPreview
                                            ? `Preview modifiee en attente - source : ${importedHtmlFilename || "HTML importe"}`
                                            : `Charge : ${importedHtmlFilename || "HTML importe"}`}
                                    </p>
                                    <label className="mt-3 block text-xs font-medium text-gray-600 dark:text-neutral-300">
                                        Consigne
                                        <textarea
                                            value={editHtmlPrompt}
                                            onChange={(event) => setEditHtmlPrompt(event.target.value)}
                                            placeholder="Ex: rends le template plus compact, reduis les marges, passe en deux colonnes, renforce le style courrier..."
                                            className="mt-2 min-h-20 w-full resize-y rounded-lg border border-gray-200 bg-white p-3 text-sm outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                        />
                                    </label>
                                    <label className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-200">
                                        <span>
                                            <span className="block font-semibold">Preserver les zones existantes</span>
                                            <span className="mt-0.5 block text-[11px] text-gray-500 dark:text-neutral-500">
                                                Evite les suppressions accidentelles, sauf si la consigne demande clairement de modifier la structure.
                                            </span>
                                        </span>
                                        <input
                                            type="checkbox"
                                            checked={preserveHtmlVariables}
                                            onChange={(event) => setPreserveHtmlVariables(event.target.checked)}
                                        />
                                    </label>
                                    <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                        <p className="mb-2 text-xs font-semibold text-gray-700 dark:text-neutral-200">Police du document</p>
                                        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                                            <select
                                                value={selectedDocumentFont}
                                                onChange={(event) => setSelectedDocumentFont(event.target.value as DocumentFontId)}
                                                className="rounded-md border border-gray-200 bg-white px-2 py-2 text-xs text-gray-900 outline-hidden dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                            >
                                                {DOCUMENT_FONT_OPTIONS.map((font) => (
                                                    <option key={font.id} value={font.id}>
                                                        {font.label} - {font.description}
                                                    </option>
                                                ))}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={() => void applyDocumentFont()}
                                                disabled={isApplyingDocumentFont || !importedHtmlPreview}
                                                className="rounded-md border border-gray-900 bg-white px-3 py-2 text-xs font-medium text-gray-900 disabled:opacity-40 dark:border-white/20 dark:bg-[#181817] dark:text-neutral-100"
                                            >
                                                {isApplyingDocumentFont ? "Application..." : "Changement police du doc"}
                                            </button>
                                        </div>
                                    </div>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => void editImportedHtml()}
                                            disabled={isEditingHtml || !importedHtmlPreview || !editHtmlPrompt.trim()}
                                            className="flex-1 rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                        >
                                            {isEditingHtml ? "Modification..." : "Modifier HTML"}
                                        </button>
                                    </div>
                                    {pendingModifiedHtmlPreview && (
                                        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-300/30 dark:bg-amber-400/10 dark:text-amber-100">
                                            <p className="font-semibold">Modification en attente</p>
                                            <p className="mt-1 opacity-80">La preview affiche la version modifiee, mais l'HTML charge n'est pas encore remplace.</p>
                                            <div className="mt-3 flex flex-wrap gap-2">
                                                <button
                                                    type="button"
                                                    onClick={overwriteImportedHtmlWithPending}
                                                    className="rounded-md bg-amber-900 px-3 py-2 text-xs font-medium text-white dark:bg-amber-200 dark:text-amber-950"
                                                >
                                                    Ecraser l'HTML charge
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={discardPendingModifiedHtml}
                                                    className="rounded-md border border-amber-300 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-200/40 dark:text-amber-100"
                                                >
                                                    Annuler la preview
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                        </>
                                    )}
                                </div>
                            )}
                            {mode === "image_html" && (
                                <div className="mt-3 rounded-lg border border-dashed border-gray-300 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                    <div
                                        role="button"
                                        tabIndex={0}
                                        onPaste={(event) => void handleImagePaste(event)}
                                        className="mb-3 rounded-lg border border-dashed border-emerald-300 bg-emerald-50 px-3 py-3 text-xs text-emerald-900 outline-hidden focus:ring-2 focus:ring-emerald-400 dark:border-emerald-300/30 dark:bg-emerald-400/10 dark:text-emerald-100"
                                    >
                                        <span className="block font-semibold">Coller une image ici ou importer un fichier</span>
                                        <span className="mt-1 block opacity-80">{importedImageFilename ? `Charge : ${importedImageFilename}` : "Ctrl+V fonctionne dans cette zone."}</span>
                                    </div>
                                    <label className="block text-xs font-medium text-gray-600 dark:text-neutral-300">
                                        Importer image
                                        <input
                                            type="file"
                                            accept="image/*"
                                            onChange={(event) => void importImageFile(event.target.files?.[0] ?? null)}
                                            className="mt-2 block w-full text-xs text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-gray-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white dark:text-neutral-300 dark:file:bg-neutral-100 dark:file:text-neutral-950"
                                        />
                                    </label>
                                    <label className="mt-3 block text-xs font-medium text-gray-600 dark:text-neutral-300">
                                        Instruction image vers HTML
                                        <textarea
                                            value={imageHtmlInstruction}
                                            onChange={(event) => setImageHtmlInstruction(event.target.value)}
                                            className="mt-2 min-h-16 w-full resize-y rounded-md border border-gray-200 bg-white p-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-100 dark:placeholder:text-neutral-600 dark:focus:border-white/25"
                                            placeholder="Ex: respecte strictement l'image, pas de tableau si absent, marges A4 classiques, conserve deux colonnes..."
                                        />
                                    </label>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setShowImportedImagePreview((value) => !value)}
                                            disabled={!importedImageDataUrl}
                                            className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                        >
                                            {showImportedImagePreview ? "Afficher HTML" : "Afficher PNG"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void generateHtmlFromImportedImage()}
                                            disabled={isReconstructingHtml || !importedImageDataUrl}
                                            className="flex-1 rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                        >
                                            {isReconstructingHtml ? "Transformation..." : "Transformer l'image en HTML"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void addVariablesToImportedImageHtml()}
                                            disabled={isTemplateizingHtml || !(pendingModifiedHtmlPreview || importedImageHtmlPreview) || !importedImageDataUrl}
                                            className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                        >
                                            {isTemplateizingHtml ? "Ajout..." : "Ajouter variables Canvas"}
                                        </button>
                                    </div>
                                    {htmlVariableReport && (
                                        <HtmlVariableReportPanel
                                            report={htmlVariableReport}
                                            onRemoveZone={(zoneId) => void removeDetectedHtmlZone(zoneId)}
                                            onUpdateZone={(zoneId, changes) => void updateDetectedHtmlZone(zoneId, changes)}
                                        />
                                    )}
                                </div>
                            )}
                            {(generatedBrief || generationError) && (
                                <p className={`mt-3 text-xs ${generationError ? "text-red-600 dark:text-red-300" : "text-gray-500 dark:text-neutral-400"}`}>
                                    {generationError || generatedBrief}
                                </p>
                            )}
                        </div>
                    </div>

                    <div className="min-h-0 rounded-lg border border-gray-100 bg-gray-50 p-4 dark:border-white/10 dark:bg-black/20">
                        <div className="mb-3 flex items-center justify-between">
                            <div>
                                <h2 className="text-sm font-semibold">{mode === "html" || mode === "edit_html" ? "Preview HTML" : "Preview note DOCX"}</h2>
                                <p className="text-xs text-gray-500 dark:text-neutral-500">
                                    {mode === "html" || mode === "edit_html"
                                        ? "Apercu du HTML importe ou modifie avant sauvegarde comme template Canvas."
                                        : "Apercu dynamique : selectionne un moodboard pour changer la structure."}
                                </p>
                            </div>
                            {previewHasMikeZones && currentPreviewHtml && (
                                <button
                                    type="button"
                                    onClick={() => setShowCanvasZonePreview((value) => !value)}
                                    className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-300/30 dark:bg-emerald-400/10 dark:text-emerald-100"
                                >
                                    {showCanvasZonePreview ? "Masquer zones" : "Afficher zones"}
                                </button>
                            )}
                        </div>
                        {mode === "image" && (
                            <div className="mb-3 space-y-3">
                                <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-white/[0.04] sm:flex-row sm:items-center sm:justify-between">
                                    <div>
                                        <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">
                                            {selectedMoodboard
                                                ? selectedMoodboardHasHtml
                                                    ? `${selectedMoodboard.label} deja reconstruit`
                                                    : `${selectedMoodboard.label} selectionne`
                                                : "Selectionne un moodboard"}
                                        </p>
                                        <p className="mt-0.5 text-[11px] text-gray-500 dark:text-neutral-500">
                                            Le clic choisit seulement l'image. Le bouton lance l'appel HTML et peut consommer des tokens.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (selectedMoodboard) void reconstructHtmlFromMoodboard(selectedMoodboard);
                                        }}
                                        disabled={!selectedMoodboard || selectedMoodboardIsReconstructing || selectedMoodboardHasHtml}
                                        className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        {selectedMoodboardIsReconstructing
                                            ? "Generation HTML..."
                                            : selectedMoodboardHasHtml
                                              ? "HTML deja genere"
                                              : "Generer HTML depuis ce moodboard"}
                                    </button>
                                </div>
                            <div className="flex gap-2 overflow-x-auto pb-1">
                                {(moodboardImages.length
                                    ? moodboardImages.map((image, index) => ({
                                          id: image.id,
                                          label: String.fromCharCode(65 + index),
                                          title: image.title ?? image.label,
                                          detail: "Image generee par OpenAI",
                                          dataUrl: image.data_url,
                                      }))
                                    : [
                                          { id: "placeholder-a", label: "A", title: "Une colonne nette", detail: "Intro, filet, corps principal", dataUrl: "" },
                                          { id: "placeholder-b", label: "B", title: "Memo visuel", detail: "Blocs courts, hierarchy forte", dataUrl: "" },
                                          { id: "placeholder-c", label: "C", title: "Editorial 2 colonnes", detail: "Titre centre, densite forte", dataUrl: "" },
                                      ]
                                ).map((card, index) => (
                                    <button
                                        type="button"
                                        key={card.label}
                                        onClick={() => {
                                            if (!card.dataUrl) return;
                                            setSelectedMoodboardId(card.id);
                                            setGeneratedBrief(`Moodboard ${card.label} selectionne. Clique sur "Generer HTML depuis ce moodboard" pour lancer la reconstruction.`);
                                        }}
                                        onDoubleClick={() => {
                                            const image = moodboardImages.find((item) => item.id === card.id);
                                            if (image) setExpandedMoodboard(image);
                                        }}
                                        className={`relative flex h-24 w-40 shrink-0 flex-col justify-between overflow-hidden rounded-lg border p-2 text-[11px] transition ${
                                            selectedMoodboardId === card.id
                                                ? "border-emerald-500 bg-white text-gray-700 shadow-md ring-2 ring-emerald-400"
                                                : generationCount || card.dataUrl
                                                  ? "border-gray-300 bg-white text-gray-700 shadow-sm dark:border-white/10"
                                                : "border-dashed border-gray-300 bg-white text-gray-400 dark:border-white/10"
                                        }`}
                                    >
                                        {card.dataUrl && (
                                            <img
                                                src={card.dataUrl}
                                                alt={card.title}
                                                className="absolute inset-0 h-full w-full object-cover"
                                            />
                                        )}
                                        <div className={card.dataUrl ? "relative rounded-md bg-white/90 px-2 py-1 shadow-sm" : ""}>
                                            <span className="font-semibold">Moodboard {card.label}</span>
                                        </div>
                                        {generationCount || card.dataUrl ? (
                                            <>
                                                <div className={card.dataUrl ? "relative rounded-md bg-white/90 px-2 py-1 shadow-sm" : ""}>
                                                    <span className="block truncate font-medium text-gray-900">{card.title}</span>
                                                    <span className="block truncate text-gray-500">{card.detail}</span>
                                                    <span className="block text-[10px] uppercase tracking-wide text-gray-400">
                                                        {reconstructingMoodboardIds.includes(card.id)
                                                            ? "generation HTML..."
                                                            : "clic selection / double clic zoom"}
                                                    </span>
                                                </div>
                                            </>
                                        ) : (
                                            <span>En attente de generation</span>
                                        )}
                                    </button>
                                ))}
                            </div>
                            </div>
                        )}
                        <div className={advancedOpen || mode === "image_html" ? "mb-3 rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-white/[0.04]" : "hidden"}>
                            <div className="flex flex-col gap-2 md:flex-row md:items-end">
                                <label className="flex-1 text-xs font-medium text-gray-600 dark:text-neutral-300">
                                    Enregistrer le template HTML dans un projet
                                    <select
                                        value={selectedProjectId}
                                        onChange={(event) => setSelectedProjectId(event.target.value)}
                                        className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-2 text-sm text-gray-900 outline-hidden dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                    >
                                        {projects.length ? (
                                            projects.map((project) => (
                                                <option key={project.id} value={project.id}>
                                                    {project.name}
                                                </option>
                                            ))
                                        ) : (
                                            <option value="">Aucun projet charge</option>
                                        )}
                                    </select>
                                </label>
                                <button
                                    type="button"
                                    onClick={() => void saveHtmlTemplateToProject()}
                                    disabled={isSavingTemplate || !selectedProjectId || !(generatedHtmlPreview || docwowPreviewHtml)}
                                    className="rounded-md border border-emerald-500 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 disabled:opacity-40 dark:border-emerald-300/40 dark:bg-emerald-400/10 dark:text-emerald-100"
                                >
                                    {isSavingTemplate ? "Enregistrement..." : "Enregistrer HTML"}
                                </button>
                            </div>
                            <p className="mt-2 text-[11px] text-gray-500 dark:text-neutral-500">
                                Enregistre le HTML actuellement affiche comme fichier .html dans les documents du projet. Utilisable ensuite comme template Canvas.
                            </p>
                            {currentPreviewHtml && (
                                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                                    {previewHasMikeZones ? (
                                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-800 dark:border-emerald-300/30 dark:bg-emerald-400/10 dark:text-emerald-100">
                                            Zones Canvas neutres detectees
                                        </span>
                                    ) : previewHasMikeVariables ? (
                                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 font-medium text-amber-900 dark:border-amber-300/30 dark:bg-amber-400/10 dark:text-amber-100">
                                            Anciennes variables detectees, conversion en zones au save
                                        </span>
                                    ) : (
                                        <>
                                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-1 font-medium text-amber-900 dark:border-amber-300/30 dark:bg-amber-400/10 dark:text-amber-100">
                                                HTML visuel sans variables apparentes
                                            </span>
                                            <span className="rounded-full border border-gray-200 bg-gray-50 px-2 py-1 text-gray-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-300">
                                                Au save, Mike ajoute risques / clauses / questions / recommandations
                                            </span>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                        <div className="overflow-auto rounded-lg bg-[#f4f3ef] p-3 dark:bg-black/25">
                            {mode === "image_html" && showImportedImagePreview && importedImageDataUrl ? (
                                <div className="mx-auto flex h-[760px] w-full max-w-[760px] items-start justify-center overflow-auto rounded-md bg-white p-3 shadow-sm">
                                    <img
                                        src={importedImageDataUrl}
                                        alt={importedImageFilename || "Preview image importee"}
                                        className="max-h-none w-auto max-w-full rounded-sm object-contain"
                                    />
                                </div>
                            ) : docwowPreviewHtml ? (
                                <iframe
                                    title="Preview Docwow"
                                    srcDoc={docwowPreviewHtml}
                                    sandbox=""
                                    className="mx-auto h-[760px] w-full max-w-[760px] rounded-md bg-white shadow-sm"
                                />
                            ) : generatedHtmlPreview ? (
                                <iframe
                                    title="Preview HTML reconstruit"
                                    srcDoc={visibleZonePreviewHtml}
                                    sandbox=""
                                    className="mx-auto h-[760px] w-full max-w-[760px] rounded-md bg-white shadow-sm"
                                />
                            ) : (
                                renderPreviewDocument()
                            )}
                        </div>
                    </div>
                </section>
            </div>
            {expandedMoodboard && (
                <div
                    className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
                    onClick={() => setExpandedMoodboard(null)}
                >
                    <div className="max-h-[92vh] max-w-5xl overflow-hidden rounded-xl bg-white p-3 shadow-2xl" onClick={(event) => event.stopPropagation()}>
                        <div className="mb-2 flex items-center justify-between gap-3">
                            <p className="text-sm font-medium text-gray-900">{expandedMoodboard.label}</p>
                            <button
                                type="button"
                                onClick={() => setExpandedMoodboard(null)}
                                className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
                            >
                                Fermer
                            </button>
                        </div>
                        <img
                            src={expandedMoodboard.data_url}
                            alt={expandedMoodboard.label}
                            className="max-h-[82vh] w-auto max-w-full rounded-lg object-contain"
                        />
                    </div>
                </div>
            )}
            {isModifyInspectorOpen && (
                <div
                    className="fixed inset-0 z-[190] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
                    onClick={() => setIsModifyInspectorOpen(false)}
                >
                    <div
                        className="grid h-[92vh] w-full max-w-7xl overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl dark:border-white/10 dark:bg-[#1b1b1a] lg:grid-cols-[360px_1fr]"
                        onClick={(event) => event.stopPropagation()}
                    >
                        <aside className="flex min-h-0 flex-col gap-4 overflow-y-auto border-r border-gray-100 p-4 dark:border-white/10">
                            <div className="flex items-start justify-between gap-3">
                                <div>
                                    <p className="text-xs text-gray-400 dark:text-neutral-500">Modifier HTML</p>
                                    <h2 className="font-serif text-xl font-medium text-gray-950 dark:text-neutral-50">Inspection du template</h2>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setIsModifyInspectorOpen(false)}
                                    className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                >
                                    Fermer
                                </button>
                            </div>

                            <section className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">Choisir un HTML projet</p>
                                <div className="mt-2 grid gap-2">
                                    <select
                                        value={selectedProjectId}
                                        onChange={(event) => setSelectedProjectId(event.target.value)}
                                        className="rounded-md border border-gray-200 bg-white px-2 py-2 text-xs text-gray-900 outline-hidden dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                    >
                                        {projects.length ? projects.map((project) => (
                                            <option key={project.id} value={project.id}>{project.name}</option>
                                        )) : <option value="">Aucun projet</option>}
                                    </select>
                                    <select
                                        value={selectedLibraryTemplateId}
                                        onChange={(event) => setSelectedLibraryTemplateId(event.target.value)}
                                        disabled={isLoadingProjectHtmlTemplates || !projectHtmlTemplates.length}
                                        className="rounded-md border border-gray-200 bg-white px-2 py-2 text-xs text-gray-900 outline-hidden disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                    >
                                        {projectHtmlTemplates.length ? projectHtmlTemplates.map((template) => (
                                            <option key={template.id} value={template.id}>{template.filename}</option>
                                        )) : <option value="">{isLoadingProjectHtmlTemplates ? "Chargement..." : "Aucun HTML"}</option>}
                                    </select>
                                    <button
                                        type="button"
                                        onClick={() => loadHtmlTemplateFromLibrary()}
                                        disabled={!selectedLibraryTemplateId}
                                        className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        Charger dans Modifier
                                    </button>
                                </div>
                            </section>

                            <section className="rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">Importer .html</p>
                                <input
                                    type="file"
                                    accept=".html,text/html"
                                    onChange={(event) => void importHtmlFile(event.target.files?.[0] ?? null)}
                                    className="mt-2 block w-full text-xs text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-gray-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white dark:text-neutral-300 dark:file:bg-neutral-100 dark:file:text-neutral-950"
                                />
                            </section>

                            <section className="rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => void checkImportedHtmlVariables()}
                                        disabled={isCheckingHtmlVariables || !(pendingModifiedHtmlPreview || importedHtmlPreview)}
                                        className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200"
                                    >
                                        {isCheckingHtmlVariables ? "Check..." : "Reperer variables"}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void addVariablesToImportedHtml()}
                                        disabled={isTemplateizingHtml || !importedHtmlPreview}
                                        className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        {isTemplateizingHtml ? "Ajout..." : "Ajouter variables Canvas"}
                                    </button>
                                </div>
                                {htmlVariableReport && (
                                    <HtmlVariableReportPanel
                                        report={htmlVariableReport}
                                        onRemoveZone={(zoneId) => void removeDetectedHtmlZone(zoneId)}
                                        onUpdateZone={(zoneId, changes) => void updateDetectedHtmlZone(zoneId, changes)}
                                    />
                                )}
                            </section>

                            <section className="rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">Sauvegarde projet</p>
                                <button
                                    type="button"
                                    onClick={() => void saveHtmlTemplateToProject()}
                                    disabled={isSavingTemplate || !selectedProjectId || !(generatedHtmlPreview || docwowPreviewHtml)}
                                    className="mt-2 w-full rounded-md border border-emerald-500 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 disabled:opacity-40 dark:border-emerald-300/40 dark:bg-emerald-400/10 dark:text-emerald-100"
                                >
                                    {isSavingTemplate ? "Enregistrement..." : "Enregistrer la preview HTML"}
                                </button>
                            </section>
                        </aside>

                        <section className="flex min-h-0 flex-col bg-[#f4f3ef] p-4 dark:bg-black/30">
                            <div className="mb-3 flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-xs font-medium text-gray-500 dark:text-neutral-400">
                                        {pendingModifiedHtmlPreview ? "Preview modifiee en attente" : importedHtmlFilename || "Aucun HTML charge"}
                                    </p>
                                    <h3 className="text-sm font-semibold text-gray-900 dark:text-neutral-100">Apercu HTML grand format</h3>
                                </div>
                                {pendingModifiedHtmlPreview && (
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={overwriteImportedHtmlWithPending}
                                            className="rounded-md bg-amber-900 px-3 py-2 text-xs font-medium text-white dark:bg-amber-200 dark:text-amber-950"
                                        >
                                            Ecraser
                                        </button>
                                        <button
                                            type="button"
                                            onClick={discardPendingModifiedHtml}
                                            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200"
                                        >
                                            Annuler
                                        </button>
                                    </div>
                                )}
                            </div>
                            <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-white p-3 shadow-inner dark:bg-[#111]">
                                {modifyInspectorPreviewHtml ? (
                                    <iframe
                                        title="Preview HTML modification"
                                        srcDoc={modifyInspectorPreviewHtml}
                                        sandbox=""
                                        className="mx-auto h-full min-h-[760px] w-full max-w-[920px] rounded-md bg-white shadow-sm"
                                    />
                                ) : (
                                    <div className="flex h-full min-h-[520px] items-center justify-center rounded-lg border border-dashed border-gray-300 text-sm text-gray-400 dark:border-white/10 dark:text-neutral-500">
                                        Charge un HTML depuis la bibliotheque ou importe un fichier.
                                    </div>
                                )}
                            </div>
                        </section>
                    </div>
                </div>
            )}
        </main>
    );
}

function FlaskConicalMini() {
    return <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />;
}
