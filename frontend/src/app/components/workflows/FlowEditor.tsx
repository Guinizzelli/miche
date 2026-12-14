"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    CheckCircle2,
    Circle,
    FileText,
    GitBranch,
    ListChecks,
    MessageSquare,
    Minus,
    MoreHorizontal,
    Plug,
    Plus,
    Sparkles,
    StickyNote,
    Trash2,
    X,
} from "lucide-react";
import type { DocxAnalysisTemplate, FlowConfig, FlowStep, FlowStepType, HtmlTemplateDocument, MikeProject } from "@/app/components/shared/types";
import {
    applyWorkflowPipelexModels,
    auditWorkflowPipelexModels,
    autoMapWorkflowHtmlZones,
    editWorkflowWithPipelex,
    generateDocxAnalysisTemplate,
    generateWorkflowWithPipelex,
    iterateDocxAnalysisTemplate,
    listDocxAnalysisTemplates,
    listProjectHtmlTemplates,
    listProjects,
    mapWorkflowToPipelex,
    previewDocxAnalysisTemplate,
    saveDocxAnalysisTemplate,
    uploadProjectDocument,
    type PipelexModelAuditItem,
} from "@/app/lib/mikeApi";
import { ModelToggle } from "@/app/components/assistant/ModelToggle";
import { MODELS } from "@mike/client";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { buildFlowGraph, flowBranchChildren } from "./flowGraph";

const DEFAULT_PROMPT_MODEL_ID = "gpt-6.1-sol";

type CanvasNode = {
    id: string;
    kind: FlowStepType;
    title: string;
    subtitle?: string;
    intentLabel: string;
    technicalTag?: string;
    visualColor: string;
    visualIcon: string;
    noteShape?: "note" | "arrow";
    noteAngle?: number;
    noteWidth?: number;
    noteFontSize?: number;
    noteAlign?: "left" | "center" | "right";
    noteVariant?: "plain" | "boxed" | "callout";
    noteStrokeWidth?: number;
    noteStrokeStyle?: "solid" | "dashed" | "dotted";
    canvasX?: number;
    canvasY?: number;
    x: number;
    y: number;
};

const CARD_W = 280;
const CARD_H = 132;
const GAP_X = 360;
const GAP_Y = 210;
const PAD_X = 100;
const PAD_Y = 70;
const MIN_SCALE = 0.45;
const MAX_SCALE = 1.9;
const LOCALE_STORAGE_KEY = "mike_locale";

const COLOR_OPTIONS = [
    { value: "cyan", className: "bg-cyan-100 text-cyan-700" },
    { value: "sky", className: "bg-sky-100 text-sky-700" },
    { value: "amber", className: "bg-amber-100 text-amber-700" },
    { value: "violet", className: "bg-violet-100 text-violet-700" },
    { value: "lime", className: "bg-lime-100 text-lime-700" },
    { value: "rose", className: "bg-rose-100 text-rose-700" },
    { value: "slate", className: "bg-slate-100 text-slate-700" },
] as const;

const ICON_OPTIONS = [
    { value: "none", label: "Aucun", Icon: Circle },
    { value: "file", label: "Document", Icon: FileText },
    { value: "list", label: "Choix", Icon: ListChecks },
    { value: "branch", label: "Branche", Icon: GitBranch },
    { value: "sparkles", label: "IA", Icon: Sparkles },
    { value: "message", label: "Message", Icon: MessageSquare },
    { value: "check", label: "Resultat", Icon: CheckCircle2 },
    { value: "note", label: "Note", Icon: StickyNote },
] as const;

const CANVAS_TOOL_OPTIONS = [
    { id: "documents", label: "Documents du projet", description: "Utiliser le texte extrait des documents selectionnes." },
    { id: "project_search", label: "Recherche interne projet", description: "Planifie un bloc de recherche dans les documents du projet." },
    { id: "web_search", label: "Recherche web", description: "Planifie une recherche web controlee." },
    { id: "legifrance", label: "Legifrance", description: "Planifie une recherche dans les sources legislatives." },
    { id: "jurisprudence", label: "Jurisprudence", description: "Planifie une recherche de decisions." },
    { id: "mcp_external", label: "MCP externe", description: "Planifie un appel a un connecteur externe." },
    { id: "docx", label: "Generation DOCX", description: "Autoriser une sortie finale preparee pour DOCX." },
    { id: "render_html_template", label: "Template HTML", description: "Rendre le JSON final dans un template HTML du projet." },
] as const;

const DEFAULT_CANVAS_TOOL_IDS = ["documents", "docx"];

type CanvasToolId = (typeof CANVAS_TOOL_OPTIONS)[number]["id"];
const CANVAS_OPENAI_MODEL_IDS = ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-luna"] as const;

const HTML_ZONE_ROLES = [
    { value: "title", label: "Titre" },
    { value: "subtitle", label: "Sous-titre" },
    { value: "executive_summary", label: "Resume" },
    { value: "facts", label: "Faits" },
    { value: "analysis", label: "Analyse" },
    { value: "risks", label: "Risques" },
    { value: "clauses", label: "Clauses" },
    { value: "questions", label: "Questions" },
    { value: "recommendations", label: "Recommandations" },
    { value: "conclusion", label: "Conclusion" },
    { value: "free", label: "Libre" },
] as const;

const HTML_ZONE_FORMATS = [
    { value: "text", label: "Texte" },
    { value: "html", label: "Corps HTML" },
    { value: "table", label: "Tableau" },
    { value: "list", label: "Liste" },
    { value: "title", label: "Titre" },
    { value: "aside", label: "Encadre" },
    { value: "footer", label: "Footer" },
] as const;

function tr(key: string): string {
    const labels: Record<string, string> = {
        "flow.step.documents": "Documents", "flow.step.selection": "Choix", "flow.step.condition": "Condition",
        "flow.step.prompt": "Prompt IA", "flow.step.response": "Résultat", "flow.subtitle.documents": "Documents sélectionnés",
        "flow.subtitle.selection_default": "Choisir une option", "flow.subtitle.prompt_default": "Instructions du bloc",
        "flow.intent.documents": "Source", "flow.intent.selection": "Choix utilisateur", "flow.intent.condition": "Condition",
        "flow.intent.prompt": "Génération IA", "flow.intent.response": "Résultat", "flow.tag.variable": "Variable",
        "flow.tag.output": "Sortie", "flow.tag.shows": "Affiche", "flow.canvas.title": "Canvas",
        "flow.canvas.hint": "Construisez votre workflow", "flow.canvas.reset_view": "Recentrer",
        "flow.toolbar.add_selection": "Ajouter un choix", "flow.toolbar.condition": "Ajouter une condition",
        "flow.toolbar.add_prompt": "Ajouter un prompt", "flow.toolbar.add_response": "Ajouter un résultat",
        "flow.menu.modify": "Modifier", "flow.edit.title": "Titre", "flow.edit.question": "Question",
        "flow.edit.choices_comma": "Choix séparés par des virgules", "flow.ui.true_branch": "Si vrai",
        "flow.ui.false_branch": "Si faux",
    };
    return labels[key] ?? key.split(".").pop()?.replaceAll("_", " ") ?? key;
}

const DEFAULT_MODEL_ID = "gpt-6.1-sol";

function makeId(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function stepLabel(step: FlowStep) {
    if (step.type === "documents") return tr("flow.step.documents");
    if (step.type === "selection") return tr("flow.step.selection");
    if (step.type === "condition") return tr("flow.step.condition");
    if (step.type === "switch") return "Switch";
    if (step.type === "parallel") return "Parallèle";
    if (step.type === "prompt") return tr("flow.step.prompt");
    if (step.type === "note") return "Note";
    return tr("flow.step.response");
}

function defaultVisualColor(type: FlowStepType) {
    if (type === "documents") return "cyan";
    if (type === "selection") return "sky";
    if (type === "condition" || type === "switch" || type === "parallel") return "amber";
    if (type === "prompt") return "violet";
    if (type === "note") return "amber";
    return "lime";
}

function defaultVisualIcon(type: FlowStepType) {
    if (type === "documents") return "file";
    if (type === "selection") return "list";
    if (type === "condition" || type === "switch" || type === "parallel") return "branch";
    if (type === "prompt") return "sparkles";
    if (type === "note") return "note";
    return "message";
}

function colorClass(value: string) {
    return COLOR_OPTIONS.find((option) => option.value === value)?.className ?? COLOR_OPTIONS[0].className;
}

function noteVariantClass(variant: "plain" | "boxed" | "callout") {
    if (variant === "boxed") return "flow-note-card rounded-xl border bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]";
    if (variant === "callout") return "flow-note-card flow-note-callout rounded-xl border border-l-4 bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]";
    return "bg-transparent";
}

function arrowDashArray(style: "solid" | "dashed" | "dotted") {
    if (style === "dashed") return "10 7";
    if (style === "dotted") return "2 7";
    return undefined;
}

function iconFor(value: string) {
    return ICON_OPTIONS.find((option) => option.value === value)?.Icon ?? Circle;
}

function toggleToolId(values: string[], id: CanvasToolId): string[] {
    return values.includes(id) ? values.filter((value) => value !== id) : [...values, id];
}

function CanvasToolSelector({
    value,
    onChange,
    disabled,
}: {
    value: string[];
    onChange: (next: string[]) => void;
    disabled?: boolean;
}) {
    return (
        <div className="rounded-lg border border-gray-100 bg-gray-50/70 p-3 dark:border-white/10 dark:bg-white/[0.04]">
            <div className="mb-2">
                <p className="text-xs font-medium text-gray-700 dark:text-neutral-200">Outils autorises</p>
                <p className="text-[11px] text-gray-400 dark:text-neutral-500">Le generateur Pipelex ne doit utiliser que cette liste.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
                {CANVAS_TOOL_OPTIONS.map((tool) => {
                    const checked = value.includes(tool.id);
                    return (
                        <label
                            key={tool.id}
                            className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${
                                checked
                                    ? "border-gray-900 bg-white text-gray-900 dark:border-white/25 dark:bg-white/10 dark:text-neutral-100"
                                    : "border-gray-200 bg-white/70 text-gray-600 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-300"
                            } ${disabled ? "cursor-not-allowed opacity-60" : "hover:bg-white dark:hover:bg-white/[0.08]"}`}
                        >
                            <input
                                type="checkbox"
                                disabled={disabled}
                                checked={checked}
                                onChange={() => onChange(toggleToolId(value, tool.id))}
                                className="mt-0.5 h-3.5 w-3.5 rounded border-gray-300 accent-gray-900 dark:border-white/30 dark:accent-neutral-100"
                            />
                            <span>
                                <span className="block font-medium">{tool.label}</span>
                                <span className="mt-0.5 block text-[11px] text-gray-400 dark:text-neutral-500">{tool.description}</span>
                            </span>
                        </label>
                    );
                })}
            </div>
        </div>
    );
}

function hasDocxTool(values: string[]) {
    return values.includes("docx");
}

function hasHtmlTemplateTool(values: string[]) {
    return values.includes("render_html_template");
}

function templateSummary(template: DocxAnalysisTemplate | null) {
    if (!template) return "";
    const sectionCount = Array.isArray(template.render_config?.sections)
        ? template.render_config.sections.length
        : 0;
    return `${template.kind} - ${sectionCount} section(s)`;
}

type DocxPreviewSection = {
    heading?: string;
    content?: string;
    level?: number;
    table?: { headers: string[]; rows: string[][] };
};

function sampleContentForSection(kind: string, heading: string) {
    if (kind === "verdict") return "Renegocier avant signature, avec priorite sur les clauses critiques.";
    if (kind === "list") return "- Point prioritaire a verifier\n- Clause a clarifier\n- Action a demander";
    if (kind === "table") return "";
    return `Exemple de contenu pour ${heading.toLowerCase()}. Le rendu final sera genere depuis le JSON produit par Pipelex.`;
}

function sectionsFromTemplate(template: DocxAnalysisTemplate | null): DocxPreviewSection[] {
    if (!template) return [];
    const sections = Array.isArray(template.render_config?.sections) ? template.render_config.sections : [];
    return sections
        .map((raw): DocxPreviewSection | null => {
            if (!raw || typeof raw !== "object") return null;
            const section = raw as Record<string, unknown>;
            const heading = typeof section.heading === "string" ? section.heading : "Section";
            const kind = typeof section.kind === "string" ? section.kind : "text";
            const level = typeof section.level === "number" ? section.level : 1;
            if (kind === "table") {
                const columns = Array.isArray(section.columns)
                    ? section.columns
                          .map((column) => {
                              if (!column || typeof column !== "object") return null;
                              const value = column as Record<string, unknown>;
                              return typeof value.label === "string" ? value.label : null;
                          })
                          .filter((label): label is string => Boolean(label))
                    : [];
                return {
                    heading,
                    level,
                    table: {
                        headers: columns.length ? columns : ["Sujet", "Priorite", "Action"],
                        rows: [["Clause sensible", "Elevee", "Clarifier la redaction"]],
                    },
                };
            }
            return { heading, level, content: sampleContentForSection(kind, heading) };
        })
        .filter((section): section is DocxPreviewSection => Boolean(section));
}

function normalizePreviewSections(value: unknown[] | null, fallback: DocxPreviewSection[]): DocxPreviewSection[] {
    if (!value?.length) return fallback;
    return value
        .map((raw): DocxPreviewSection | null => {
            if (!raw || typeof raw !== "object") return null;
            const section = raw as Record<string, unknown>;
            const heading = typeof section.heading === "string" ? section.heading : undefined;
            const content = typeof section.content === "string" ? section.content : undefined;
            const level = typeof section.level === "number" ? section.level : 1;
            const tableRaw = section.table;
            const table =
                tableRaw && typeof tableRaw === "object"
                    ? (tableRaw as { headers?: unknown; rows?: unknown })
                    : null;
            const headers = Array.isArray(table?.headers)
                ? table.headers.map((header) => String(header))
                : [];
            const rows = Array.isArray(table?.rows)
                ? table.rows.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell)) : []))
                : [];
            return { heading, content, level, table: headers.length ? { headers, rows } : undefined };
        })
        .filter((section): section is DocxPreviewSection => Boolean(section));
}

function DocxTemplatePreview({
    template,
    sections,
    loading,
}: {
    template: DocxAnalysisTemplate | null;
    sections: DocxPreviewSection[];
    loading?: boolean;
}) {
    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-gray-100 bg-gray-100/80 p-3 dark:border-white/10 dark:bg-black/20">
            <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                    <p className="text-xs font-semibold text-gray-800 dark:text-neutral-100">Apercu DOCX</p>
                    <p className="text-[11px] text-gray-500 dark:text-neutral-500">{template ? template.title : "Aucun template selectionne"}</p>
                </div>
                {loading && <span className="text-[11px] text-gray-400 dark:text-neutral-500">Preview...</span>}
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
                <div className="mx-auto min-h-[640px] w-full max-w-[660px] bg-white px-10 py-9 font-serif text-gray-950 shadow-sm dark:bg-neutral-100 dark:text-neutral-950">
                    <h1 className="mb-6 text-center text-lg font-bold tracking-wide">{template?.title ?? "Template DOCX"}</h1>
                    {sections.length ? (
                        <div className="space-y-5">
                            {sections.map((section, index) => (
                                <section key={`${section.heading ?? "section"}-${index}`} className="space-y-2">
                                    {section.heading && (
                                        <h2 className={`${(section.level ?? 1) > 1 ? "text-sm" : "text-base"} font-bold`}>
                                            {section.heading}
                                        </h2>
                                    )}
                                    {section.table ? (
                                        <table className="w-full border-collapse text-[11px]">
                                            <thead>
                                                <tr>
                                                    {section.table.headers.map((header) => (
                                                        <th key={header} className="border border-gray-300 bg-gray-100 px-2 py-1 text-left font-bold">
                                                            {header}
                                                        </th>
                                                    ))}
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {section.table.rows.map((row, rowIndex) => (
                                                    <tr key={rowIndex}>
                                                        {section.table?.headers.map((_, cellIndex) => (
                                                            <td key={cellIndex} className="border border-gray-300 px-2 py-1 align-top">
                                                                {row[cellIndex] ?? ""}
                                                            </td>
                                                        ))}
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    ) : (
                                        <div className="whitespace-pre-line text-sm leading-6">{section.content}</div>
                                    )}
                                </section>
                            ))}
                        </div>
                    ) : (
                        <div className="rounded border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">
                            Selectionne ou genere un template pour voir sa structure.
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

function htmlTemplatePreviewDocument(template: HtmlTemplateDocument | null, showZones = false): string {
    const source = template?.html_preview?.trim();
    if (!source) {
        return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#fff;font:16px system-ui,sans-serif;color:#222}.page{max-width:760px;margin:64px auto;padding:48px;border:1px dashed #ccc;border-radius:10px;text-align:center}</style></head><body><main class="page"><h1>Template HTML</h1><p>Selectionne un fichier .html du projet pour voir son rendu.</p></main></body></html>`;
    }
    if (!showZones || !(template?.zones?.length)) return source;
    const zoneStyle = `<style id="mike-zone-debug-style">
[data-mike-zone-id]{position:relative!important;outline:2px solid #10b981!important;outline-offset:3px!important;background-image:linear-gradient(rgba(16,185,129,.08),rgba(16,185,129,.08))!important}
[data-mike-zone-id]::before{content:attr(data-mike-zone-id) " · " attr(data-mike-zone-kind);position:absolute;top:-22px;left:0;z-index:999999;background:#10b981;color:#fff;font:700 11px/1.2 Arial,sans-serif;padding:4px 6px;border-radius:4px;letter-spacing:0;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.16)}
</style>`;
    if (/<\/head>/i.test(source)) return source.replace(/<\/head>/i, `${zoneStyle}</head>`);
    return `${zoneStyle}${source}`;
}

function defaultRoleForZone(zone: NonNullable<HtmlTemplateDocument["zones"]>[number]): string {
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

function defaultFormatForZone(zone: NonNullable<HtmlTemplateDocument["zones"]>[number]): string {
    if (zone.kind === "title" || zone.kind === "text" || zone.kind === "footer") return zone.kind;
    return zone.kind;
}

function HtmlTemplatePreview({ template, loading, showZones = false }: { template: HtmlTemplateDocument | null; loading?: boolean; showZones?: boolean }) {
    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-gray-100 bg-gray-100/80 p-3 dark:border-white/10 dark:bg-black/20">
            <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                    <p className="text-xs font-semibold text-gray-800 dark:text-neutral-100">Apercu HTML</p>
                    <p className="text-[11px] text-gray-500 dark:text-neutral-500">
                        {template ? `${template.filename}${showZones && template.zones?.length ? " - zones visibles" : ""}` : "Aucun template HTML selectionne"}
                    </p>
                </div>
                {loading && <span className="text-[11px] text-gray-400 dark:text-neutral-500">Chargement...</span>}
            </div>
            <iframe
                title="Apercu template HTML"
                sandbox=""
                srcDoc={htmlTemplatePreviewDocument(template, showZones)}
                className="min-h-0 flex-1 rounded-lg border border-gray-200 bg-white dark:border-white/10"
            />
        </div>
    );
}

function stepSubtitle(step: FlowStep): string | undefined {
    const customSubtitle = step.config?.subtitle?.trim();
    if (customSubtitle) return customSubtitle;
    if (step.type === "documents") return tr("flow.subtitle.documents");
    if (step.type === "selection")
        return step.config?.prompt?.trim() || tr("flow.subtitle.selection_default");
    if (step.type === "condition") return `${step.config?.var ?? "var"} == ${step.config?.equals ?? "value"}`;
    if (step.type === "switch") return `Switch sur ${step.config?.var ?? "var"}`;
    if (step.type === "parallel") {
        const count = step.config?.branch_step_ids?.filter((id) => id.trim()).length ?? 0;
        return `${count || 0} branche(s) exécutée(s) en parallèle`;
    }
    if (step.type === "prompt")
        return (step.config?.prompt_md ?? "").split("\n").find((line) => line.trim()) ?? tr("flow.subtitle.prompt_default");
    if (step.type === "note") return step.config?.text?.trim() || "Écrire une note...";
    return `${tr("flow.intent.response")} ${step.config?.source_var ?? "final"}`;
}

function stepIntentLabel(step: FlowStep): string {
    if (step.type === "documents") return tr("flow.intent.documents");
    if (step.type === "selection") return tr("flow.intent.selection");
    if (step.type === "condition") return tr("flow.intent.condition");
    if (step.type === "switch") return "Routage";
    if (step.type === "parallel") return "Parallèle";
    if (step.type === "prompt") return tr("flow.intent.prompt");
    if (step.type === "note") return "Note";
    return tr("flow.intent.response");
}

function stepTechnicalTag(step: FlowStep): string | undefined {
    if (step.type === "selection") {
        const value = (step.config?.var ?? "").trim();
        return value ? `${tr("flow.tag.variable")}: ${value}` : undefined;
    }
    if (step.type === "prompt") {
        const value = (step.config?.output_var ?? "").trim();
        return value ? `${tr("flow.tag.output")}: ${value}` : undefined;
    }
    if (step.type === "switch") {
        const value = (step.config?.var ?? "").trim();
        return value ? `route: ${value}` : undefined;
    }
    if (step.type === "response") {
        const value = (step.config?.source_var ?? "").trim();
        return value ? `${tr("flow.tag.shows")}: ${value}` : undefined;
    }
    return undefined;
}

function availableVariables(steps: FlowStep[]) {
    const vars = new Set<string>(["documents"]);
    for (const step of steps) {
        if (step.type === "selection") {
            const value = (step.config?.var ?? "").trim();
            if (value) vars.add(value);
        }
        if (step.type === "prompt") {
            const value = (step.config?.output_var ?? "").trim();
            if (value) vars.add(value);
        }
    }
    return Array.from(vars);
}

function defaultStep(type: FlowStepType): FlowStep {
    if (type === "documents") return { id: makeId("documents"), type: "documents", title: tr("flow.step.documents"), config: {} };
    if (type === "selection")
        return {
            id: makeId("selection"),
            type: "selection",
            title: tr("flow.step.selection"),
            config: { prompt: "Select one option.", choices: ["Option A", "Option B"], var: "Selection" },
        };
    if (type === "condition")
        return {
            id: makeId("condition"),
            type: "condition",
            title: tr("flow.step.condition"),
            config: { var: "Selection", equals: "Option A" },
        };
    if (type === "switch")
        return {
            id: makeId("switch"),
            type: "switch",
            title: "Switch",
            config: {
                var: "Selection",
                cases: [
                    { value: "Option A" },
                    { value: "Option B" },
                ],
            },
        };
    if (type === "parallel")
        return {
            id: makeId("parallel"),
            type: "parallel",
            title: "Parallèle",
            config: { branch_step_ids: [], visual_color: "amber", visual_icon: "branch" },
        };
    if (type === "prompt")
        return {
            id: makeId("prompt"),
            type: "prompt",
            title: tr("flow.step.prompt"),
            config: { prompt_md: "Write your instructions here.\n\n{{documents}}", output_var: "final", model: DEFAULT_PROMPT_MODEL_ID },
        };
    if (type === "note")
        return {
            id: makeId("note"),
            type: "note",
            title: "Note",
            config: { text: "Écrire une note...", shape: "note", angle: 0, width: 280, font_size: 14, align: "left", variant: "boxed", visual_color: "slate", visual_icon: "note" },
        };
    return { id: makeId("response"), type: "response", title: tr("flow.step.response"), config: { source_var: "final" } };
}

function modelLabel(modelId?: string) {
    if (!modelId) return null;
    return MODELS.find((model) => model.id === modelId)?.label ?? modelId;
}

function buildGraph(steps: FlowStep[]) {
    const graph = buildFlowGraph(steps);
    const nodes = graph.nodes.map(({ step, x, y }) => ({
            id: step.id,
            kind: step.type,
            title: step.title?.trim() || stepLabel(step),
            subtitle: stepSubtitle(step),
            intentLabel: stepIntentLabel(step),
            technicalTag: stepTechnicalTag(step),
            visualColor: step.config?.visual_color?.trim() || defaultVisualColor(step.type),
            visualIcon: step.config?.visual_icon?.trim() || defaultVisualIcon(step.type),
            noteShape: step.type === "note" ? step.config?.shape ?? "note" : undefined,
            noteAngle: step.type === "note" ? step.config?.angle ?? 0 : undefined,
            noteWidth: step.type === "note" ? step.config?.width : undefined,
            noteFontSize: step.type === "note" ? step.config?.font_size : undefined,
            noteAlign: step.type === "note" ? step.config?.align : undefined,
            noteVariant: step.type === "note" ? step.config?.variant : undefined,
            noteStrokeWidth: step.type === "note" ? step.config?.stroke_width : undefined,
            noteStrokeStyle: step.type === "note" ? step.config?.stroke_style : undefined,
            canvasX: step.type === "note" ? step.config?.canvas_x : undefined,
            canvasY: step.type === "note" ? step.config?.canvas_y : undefined,
            x: y,
            y: x,
    }));

    return { nodes, edges: graph.edges };
}

function edgePath(a: CanvasNode, b: CanvasNode, minY: number) {
    const x1 = PAD_X + a.x * GAP_X + CARD_W;
    const y1 = PAD_Y + (a.y - minY + 2) * GAP_Y + CARD_H / 2;
    const x2 = PAD_X + b.x * GAP_X;
    const y2 = PAD_Y + (b.y - minY + 2) * GAP_Y + CARD_H / 2;
    const branchGap = a.kind === "condition" || a.kind === "switch" || a.kind === "parallel";
    const midX = branchGap ? x1 + Math.max(72, (x2 - x1) * 0.42) : x1 + (x2 - x1) / 2;
    return {
        path: `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`,
        labelX: branchGap ? midX : (x1 + x2) / 2,
        labelY: (y1 + y2) / 2 - 8,
    };
}

export function defaultFlowConfig(): FlowConfig {
    const documents: FlowStep = defaultStep("documents");
    const selection: FlowStep = {
        id: makeId("selection"),
        type: "selection",
        title: "Selection",
        config: {
            prompt: "Select whether they represent the buyer or the supplier.",
            choices: ["Option A", "Option B"],
            var: "Selection",
        },
    };
    const condition: FlowStep = {
        id: makeId("condition"),
        type: "condition",
        title: "Condition",
        config: { var: "Selection", equals: "Option A" },
    };
    const promptA: FlowStep = {
        id: makeId("prompt"),
        type: "prompt",
        title: "Prompt A",
        config: { prompt_md: "Write branch A instructions.\n\n{{documents}}", output_var: "branchA", model: DEFAULT_PROMPT_MODEL_ID },
    };
    const promptB: FlowStep = {
        id: makeId("prompt"),
        type: "prompt",
        title: "Prompt B",
        config: { prompt_md: "Write branch B instructions.\n\n{{documents}}", output_var: "branchB", model: DEFAULT_PROMPT_MODEL_ID },
    };
    const responseA: FlowStep = {
        id: makeId("response"),
        type: "response",
        title: "Response",
        config: { source_var: "branchA" },
    };
    const responseB: FlowStep = {
        id: makeId("response"),
        type: "response",
        title: "Response",
        config: { source_var: "branchB" },
    };
    if ("next_step_id" in documents) documents.next_step_id = selection.id;
    selection.next_step_id = condition.id;
    if (condition.type === "condition") {
        condition.config = { ...(condition.config ?? {}), if_true_step_id: promptA.id, if_false_step_id: promptB.id };
    }
    promptA.next_step_id = responseA.id;
    promptB.next_step_id = responseB.id;
    return { version: 1, steps: [documents, selection, condition, promptA, promptB, responseA, responseB] };
}

interface Props {
    workflowId?: string;
    value: FlowConfig;
    onChange: (next: FlowConfig) => void;
    readOnly?: boolean;
    centerFirstBlockOnMount?: boolean;
}

export function FlowEditor({ workflowId, value, onChange, readOnly = false, centerFirstBlockOnMount = false }: Props) {
    const { profile } = useUserProfile();
    const steps = value.steps ?? [];
    const graph = useMemo(() => buildGraph(steps), [steps]);
    const nodesById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
    const [selectedId, setSelectedId] = useState<string | null>(steps[0]?.id ?? null);
    const [menuId, setMenuId] = useState<string | null>(null);
    const [addBlockMenuOpen, setAddBlockMenuOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [inlineEdit, setInlineEdit] = useState<{ id: string; field: "title" | "subtitle" } | null>(null);
    const [inlineDraft, setInlineDraft] = useState("");
    const [styleOpen, setStyleOpen] = useState(false);
    const [choiceDraft, setChoiceDraft] = useState("");
    const [viewport, setViewport] = useState({ x: 0, y: 0, scale: 1 });
    const [dragging, setDragging] = useState(false);
    const [draggingAnnotation, setDraggingAnnotation] = useState<{
        id: string;
        startX: number;
        startY: number;
        originX: number;
        originY: number;
    } | null>(null);
    const [pipelexMapOpen, setPipelexMapOpen] = useState(false);
    const [pipelexMapLoading, setPipelexMapLoading] = useState(false);
    const [pipelexMapResult, setPipelexMapResult] = useState<{
        ok: boolean;
        method: string;
        methodPath: string;
        stdout: string;
        stderr: string;
        error?: string;
    } | null>(null);
    const [pipelexGenerateOpen, setPipelexGenerateOpen] = useState(false);
    const [pipelexGeneratePrompt, setPipelexGeneratePrompt] = useState("");
    const [pipelexGenerateAllowedTools, setPipelexGenerateAllowedTools] = useState<string[]>(DEFAULT_CANVAS_TOOL_IDS);
    const [pipelexGenerateLoading, setPipelexGenerateLoading] = useState(false);
    const [pipelexGenerateError, setPipelexGenerateError] = useState("");
    const [docxTemplates, setDocxTemplates] = useState<DocxAnalysisTemplate[]>([]);
    const [docxTemplatesLoading, setDocxTemplatesLoading] = useState(false);
    const [docxTemplateError, setDocxTemplateError] = useState("");
    const [selectedDocxTemplateId, setSelectedDocxTemplateId] = useState(value.docx_template_id ?? "system-note-avocat");
    const [projects, setProjects] = useState<MikeProject[]>([]);
    const [selectedHtmlTemplateProjectId, setSelectedHtmlTemplateProjectId] = useState(value.html_template_project_id ?? "");
    const [htmlTemplates, setHtmlTemplates] = useState<HtmlTemplateDocument[]>([]);
    const [htmlTemplatesLoading, setHtmlTemplatesLoading] = useState(false);
    const [htmlTemplateError, setHtmlTemplateError] = useState("");
    const [selectedHtmlTemplateId, setSelectedHtmlTemplateId] = useState(value.html_template_document_id ?? "");
    const [htmlTemplateMappingOpen, setHtmlTemplateMappingOpen] = useState(false);
    const [htmlTemplateAutoMappingLoading, setHtmlTemplateAutoMappingLoading] = useState(false);
    const [htmlTemplateAutoMappingNote, setHtmlTemplateAutoMappingNote] = useState("");
    const [templateGeneratorOpen, setTemplateGeneratorOpen] = useState(false);
    const [templatePrompt, setTemplatePrompt] = useState("");
    const [templateInstruction, setTemplateInstruction] = useState("");
    const [templateDraft, setTemplateDraft] = useState<DocxAnalysisTemplate | null>(null);
    const [templateBusy, setTemplateBusy] = useState(false);
    const [templatePreview, setTemplatePreview] = useState<unknown[] | null>(null);
    const [pipelexEditOpen, setPipelexEditOpen] = useState(false);
    const [pipelexEditInstruction, setPipelexEditInstruction] = useState("");
    const [pipelexEditAllowedTools, setPipelexEditAllowedTools] = useState<string[]>(DEFAULT_CANVAS_TOOL_IDS);
    const [pipelexEditLoading, setPipelexEditLoading] = useState(false);
    const [pipelexEditApplying, setPipelexEditApplying] = useState(false);
    const [pipelexEditError, setPipelexEditError] = useState("");
    const [pipelexEditTemplateLocked, setPipelexEditTemplateLocked] = useState(false);
    const [pipelexEditPreview, setPipelexEditPreview] = useState<{
        flow_config: unknown;
        current_method?: string;
        pipelex: {
            ok: boolean;
            method: string;
            methodPath: string;
            stdout: string;
            stderr: string;
            error?: string;
        };
    } | null>(null);
    const [modelAuditOpen, setModelAuditOpen] = useState(false);
    const [modelAuditLoading, setModelAuditLoading] = useState(false);
    const [modelAuditApplying, setModelAuditApplying] = useState(false);
    const [modelAuditError, setModelAuditError] = useState("");
    const [modelAuditResult, setModelAuditResult] = useState<{
        source: "api" | "heuristic";
        audit_model: string;
        method: string;
        items: PipelexModelAuditItem[];
        summary: {
            total_pipes: number;
            proposed_changes: number;
            auto_apply_changes: number;
            current_models: string[];
            suggested_models: string[];
        };
    } | null>(null);
    const [modelAuditSelections, setModelAuditSelections] = useState<Record<string, { enabled: boolean; model: string }>>({});
    const panStartRef = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const addBlockMenuRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLDivElement>(null);
    const centeredOnMountRef = useRef(false);

    useEffect(() => {
        if (!selectedId || !steps.some((s) => s.id === selectedId)) setSelectedId(steps[0]?.id ?? null);
    }, [selectedId, steps]);

    useEffect(() => {
        setStyleOpen(false);
    }, [editingId]);

    useEffect(() => {
        const step = steps.find((s) => s.id === editingId);
        setChoiceDraft(step?.type === "selection" ? (step.config?.choices ?? []).join(", ") : "");
    }, [editingId]);

    useEffect(() => {
        function onClick(e: MouseEvent) {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuId(null);
            if (addBlockMenuRef.current && !addBlockMenuRef.current.contains(e.target as Node)) setAddBlockMenuOpen(false);
        }
        document.addEventListener("mousedown", onClick);
        return () => document.removeEventListener("mousedown", onClick);
    }, []);

    useEffect(() => {
        setSelectedDocxTemplateId(value.docx_template_id ?? "system-note-avocat");
    }, [value.docx_template_id]);

    useEffect(() => {
        setSelectedHtmlTemplateId(value.html_template_document_id ?? "");
    }, [value.html_template_document_id]);

    useEffect(() => {
        if (value.html_template_project_id) setSelectedHtmlTemplateProjectId(value.html_template_project_id);
    }, [value.html_template_project_id]);

    useEffect(() => {
        let cancelled = false;
        setDocxTemplatesLoading(true);
        setDocxTemplateError("");
        listDocxAnalysisTemplates()
            .then((templates) => {
                if (cancelled) return;
                setDocxTemplates(templates);
                if (!templates.some((template) => template.id === selectedDocxTemplateId)) {
                    setSelectedDocxTemplateId(templates[0]?.id ?? "system-note-avocat");
                }
            })
            .catch((error) => {
                if (!cancelled) setDocxTemplateError(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                if (!cancelled) setDocxTemplatesLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        listProjects()
            .then((rows) => {
                if (cancelled) return;
                setProjects(rows);
                setSelectedHtmlTemplateProjectId((current) => current || rows[0]?.id || "");
            })
            .catch((error) => {
                if (!cancelled) setHtmlTemplateError(error instanceof Error ? error.message : String(error));
            });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (!selectedHtmlTemplateProjectId) {
            setHtmlTemplates([]);
            return;
        }
        let cancelled = false;
        setHtmlTemplatesLoading(true);
        setHtmlTemplateError("");
        listProjectHtmlTemplates(selectedHtmlTemplateProjectId)
            .then((templates) => {
                if (cancelled) return;
                setHtmlTemplates(templates);
                if (!templates.some((template) => template.id === selectedHtmlTemplateId)) {
                    const nextId = value.html_template_document_id && templates.some((template) => template.id === value.html_template_document_id)
                        ? value.html_template_document_id
                        : templates[0]?.id ?? "";
                    setSelectedHtmlTemplateId(nextId);
                }
            })
            .catch((error) => {
                if (!cancelled) {
                    setHtmlTemplates([]);
                    setHtmlTemplateError(error instanceof Error ? error.message : String(error));
                }
            })
            .finally(() => {
                if (!cancelled) setHtmlTemplatesLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [selectedHtmlTemplateProjectId, selectedHtmlTemplateId, value.html_template_document_id]);

    useEffect(() => {
        if (!centerFirstBlockOnMount || centeredOnMountRef.current) return;
        const firstNode = graph.nodes[0];
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!firstNode || !rect) return;

        const left = PAD_X + firstNode.x * GAP_X;
        const top = PAD_Y + (firstNode.y + 2) * GAP_Y;
        const nodeCenterX = left + CARD_W / 2;
        const nodeCenterY = top + CARD_H / 2;

        centeredOnMountRef.current = true;
        setSelectedId(firstNode.id);
        setViewport({
            x: rect.width / 2 - nodeCenterX,
            y: rect.height / 2 - nodeCenterY,
            scale: 1,
        });
    }, [centerFirstBlockOnMount, graph.nodes]);

    const selected = useMemo(() => steps.find((s) => s.id === selectedId) ?? null, [selectedId, steps]);
    const editing = useMemo(() => steps.find((s) => s.id === editingId) ?? null, [editingId, steps]);
    const variables = useMemo(() => availableVariables(steps), [steps]);
    const selectedDocxTemplate = useMemo(
        () => docxTemplates.find((template) => template.id === selectedDocxTemplateId) ?? null,
        [docxTemplates, selectedDocxTemplateId],
    );
    const selectedHtmlTemplate = useMemo(
        () => htmlTemplates.find((template) => template.id === selectedHtmlTemplateId) ?? null,
        [htmlTemplates, selectedHtmlTemplateId],
    );
    const selectedHtmlTemplateVariables = useMemo(
        () => selectedHtmlTemplate
            ? [...selectedHtmlTemplate.variables.escaped, ...selectedHtmlTemplate.variables.raw.map((v) => `${v} (HTML)`)]
            : [],
        [selectedHtmlTemplate],
    );
    const selectedHtmlTemplateZones = selectedHtmlTemplate?.zones ?? [];
    const selectedHtmlTemplateHasVariables = selectedHtmlTemplateVariables.length > 0 || selectedHtmlTemplateZones.length > 0;
    const htmlTemplateGenerateInvalid =
        hasHtmlTemplateTool(pipelexGenerateAllowedTools) && (!selectedHtmlTemplate || !selectedHtmlTemplateHasVariables);
    const htmlTemplateEditInvalid =
        hasHtmlTemplateTool(pipelexEditAllowedTools) && selectedHtmlTemplate ? !selectedHtmlTemplateHasVariables : false;
    const previewTemplate = templateDraft ?? selectedDocxTemplate;
    const docxPreviewSections = useMemo(
        () => normalizePreviewSections(templatePreview, sectionsFromTemplate(previewTemplate)),
        [previewTemplate, templatePreview],
    );
    const EditingIcon = editing
        ? iconFor(editing.config?.visual_icon?.trim() || defaultVisualIcon(editing.type))
        : Circle;
    const forbiddenNext = useMemo(() => {
        const map = new Map<string, Set<string>>();
        for (const step of steps) {
            if (step.type !== "condition") continue;
            const a = step.config?.if_true_step_id?.trim();
            const b = step.config?.if_false_step_id?.trim();
            if (!a || !b || a === b) continue;
            if (!map.has(a)) map.set(a, new Set());
            if (!map.has(b)) map.set(b, new Set());
            map.get(a)?.add(b);
            map.get(b)?.add(a);
        }
        return map;
    }, [steps]);

    function ensureHtmlZoneMapping(template: HtmlTemplateDocument | null = selectedHtmlTemplate) {
        const zones = template?.zones ?? [];
        if (!zones.length) return value.html_template_zone_mapping ?? {};
        const current = value.html_template_zone_mapping ?? {};
        const next = { ...current };
        let changed = false;
        for (const zone of zones) {
            if (!next[zone.id]) {
                next[zone.id] = {
                    role: defaultRoleForZone(zone),
                    format: defaultFormatForZone(zone),
                    instruction: "",
                    disabled: false,
                };
                changed = true;
            }
        }
        for (const key of Object.keys(next)) {
            if (!zones.some((zone) => zone.id === key)) {
                delete next[key];
                changed = true;
            }
        }
        if (changed) onChange({ ...value, html_template_zone_mapping: next });
        return next;
    }

    function updateHtmlZoneMapping(zoneId: string, patch: Partial<{ role: string; format: string; instruction: string; disabled: boolean }>) {
        const current = value.html_template_zone_mapping ?? ensureHtmlZoneMapping();
        const next = {
            ...current,
            [zoneId]: {
                role: current[zoneId]?.role ?? "free",
                format: current[zoneId]?.format ?? "html",
                instruction: current[zoneId]?.instruction ?? "",
                disabled: current[zoneId]?.disabled ?? false,
                ...patch,
            },
        };
        onChange({ ...value, html_template_zone_mapping: next });
    }

    async function autoOptimizeHtmlZoneMapping() {
        if (!workflowId || !selectedHtmlTemplateId || !selectedHtmlTemplateProjectId || !selectedHtmlTemplateZones.length) return;
        setHtmlTemplateAutoMappingLoading(true);
        setHtmlTemplateError("");
        setHtmlTemplateAutoMappingNote("Capture du preview et optimisation avec GPT-5.4 mini...");
        try {
            const currentMapping = ensureHtmlZoneMapping();
            const result = await autoMapWorkflowHtmlZones({
                workflowId,
                flow_config: value,
                html_template_document_id: selectedHtmlTemplateId,
                html_template_project_id: selectedHtmlTemplateProjectId,
                current_mapping: currentMapping,
                canvas_prompt: pipelexGeneratePrompt || pipelexEditInstruction || value.pipelex_mthds || "",
            });
            onChange({
                ...value,
                html_template_document_id: selectedHtmlTemplateId,
                html_template_project_id: selectedHtmlTemplateProjectId,
                html_template_zone_mapping: result.mapping,
            });
            setHtmlTemplateAutoMappingNote(result.notes?.trim() || `Assignation optimisee avec ${result.model}.`);
        } catch (error) {
            setHtmlTemplateAutoMappingNote("");
            setHtmlTemplateError(error instanceof Error ? error.message : String(error));
        } finally {
            setHtmlTemplateAutoMappingLoading(false);
        }
    }

    function applyHtmlTemplateSelection(templateId: string, projectId = selectedHtmlTemplateProjectId) {
        setSelectedHtmlTemplateId(templateId);
        setHtmlTemplateAutoMappingNote("");
        const nextTemplate = htmlTemplates.find((template) => template.id === templateId) ?? null;
        const zoneMapping = nextTemplate?.zones?.length
            ? Object.fromEntries(nextTemplate.zones.map((zone) => [zone.id, {
                role: defaultRoleForZone(zone),
                format: defaultFormatForZone(zone),
                instruction: "",
                disabled: false,
            }]))
            : undefined;
        onChange({
            ...value,
            html_template_document_id: templateId || undefined,
            html_template_project_id: templateId ? (projectId || undefined) : undefined,
            html_template_zone_mapping: zoneMapping,
        });
    }

    function openHtmlTemplateMappingConfigurator() {
        setHtmlTemplateError("");
        const templateId = value.html_template_document_id || selectedHtmlTemplateId || htmlTemplates[0]?.id || "";
        const projectId = value.html_template_project_id || selectedHtmlTemplateProjectId || projects[0]?.id || "";
        if (projectId && projectId !== selectedHtmlTemplateProjectId) setSelectedHtmlTemplateProjectId(projectId);
        if (templateId && templateId !== selectedHtmlTemplateId) setSelectedHtmlTemplateId(templateId);
        const template = htmlTemplates.find((item) => item.id === templateId) ?? selectedHtmlTemplate;
        const mapping = template?.zones?.length
            ? ensureHtmlZoneMapping(template)
            : value.html_template_zone_mapping;
        onChange({
            ...value,
            html_template_document_id: templateId || value.html_template_document_id,
            html_template_project_id: projectId || value.html_template_project_id,
            html_template_zone_mapping: mapping,
        });
        setHtmlTemplateMappingOpen(true);
    }

    async function loadHtmlTemplateFileForMapping(file: File | null) {
        if (!file) return;
        setHtmlTemplateError("");
        if (!file.name.toLowerCase().endsWith(".html")) {
            setHtmlTemplateError("Choisis un fichier .html.");
            return;
        }
        const projectId = selectedHtmlTemplateProjectId || projects[0]?.id || "";
        if (!projectId) {
            setHtmlTemplateError("Selectionne d'abord un projet pour stocker le template HTML.");
            return;
        }
        setHtmlTemplatesLoading(true);
        try {
            const uploaded = await uploadProjectDocument(projectId, file);
            const templates = await listProjectHtmlTemplates(projectId);
            setSelectedHtmlTemplateProjectId(projectId);
            setHtmlTemplates(templates);
            const nextTemplate = templates.find((template) => template.id === uploaded.id)
                ?? templates.find((template) => template.filename === uploaded.filename)
                ?? null;
            if (!nextTemplate) {
                setHtmlTemplateError("Template importe, mais il n'est pas encore detecte comme template HTML. Verifie qu'il contient des zones/variables Mike.");
                return;
            }
            const zoneMapping = nextTemplate.zones?.length
                ? Object.fromEntries(nextTemplate.zones.map((zone) => [zone.id, {
                    role: defaultRoleForZone(zone),
                    format: defaultFormatForZone(zone),
                    instruction: "",
                    disabled: false,
                }]))
                : undefined;
            setSelectedHtmlTemplateId(nextTemplate.id);
            onChange({
                ...value,
                html_template_document_id: nextTemplate.id,
                html_template_project_id: projectId,
                html_template_zone_mapping: zoneMapping,
            });
        } catch (error) {
            setHtmlTemplateError(error instanceof Error ? error.message : String(error));
        } finally {
            setHtmlTemplatesLoading(false);
        }
    }

    function buildHtmlTemplatePipelexEditInstruction(template: HtmlTemplateDocument | null = selectedHtmlTemplate) {
        const zones = template?.zones ?? [];
        const mapping = ensureHtmlZoneMapping(template);
        const lines = zones.map((zone) => {
            const mapped = mapping[zone.id] ?? {
                role: defaultRoleForZone(zone),
                format: defaultFormatForZone(zone),
                instruction: "",
                disabled: false,
            };
            if (mapped.disabled) {
                return `- ${zone.id}: zone supprimee. Dans template_orchestrator, renvoyer exactement "__MIKE_ZONE_UNUSED__".`;
            }
            return `- ${zone.id}: role=${mapped.role}; format=${mapped.format}; label="${zone.label}"; instruction="${mapped.instruction || ""}".`;
        });

        return `Mets a jour uniquement la partie template HTML du bundle Pipelex existant.

Objectif :
- conserver la logique metier existante ;
- conserver ou ajouter les deux dernieres pipes content_orchestrator puis template_orchestrator ;
- adapter template_orchestrator au template HTML actif ;
- respecter exactement le mapping des zones ci-dessous.

Template HTML actif : ${template?.filename ?? "template actif"}

Mapping des zones :
${lines.join("\n")}

Regles obligatoires :
- template_orchestrator doit retourner uniquement un JSON strict avec un objet "zones".
- Toutes les zones listees doivent etre presentes dans "zones".
- Pour les zones supprimees, la valeur doit etre exactement "__MIKE_ZONE_UNUSED__".
- Pour les zones en format title, text ou footer : texte brut uniquement, aucun HTML.
- Pour les zones en format html ou aside : HTML simple uniquement avec p, ul, li, h2, h3, strong.
- Pour les zones en format table : table HTML simple avec table, thead, tbody, tr, th, td.
- Ne modifie pas les autres pipes sauf si c'est necessaire pour faire consommer content_json par template_orchestrator.
- Ne change pas les modeles API existants.`;
    }

    function openPipelexEditFromHtmlTemplateConfig() {
        setPipelexEditAllowedTools((current) => {
            const base = current.filter((tool) => tool !== "docx");
            return Array.from(new Set([...base, "documents", "render_html_template"]));
        });
        setPipelexEditInstruction(buildHtmlTemplatePipelexEditInstruction());
        setPipelexEditPreview(null);
        setPipelexEditError("");
        setPipelexEditTemplateLocked(true);
        setHtmlTemplateMappingOpen(false);
        setPipelexEditOpen(true);
    }

    function setStep(next: FlowStep) {
        const nextSteps = steps.map((s) => (s.id === next.id ? next : s)).map((s) => {
            if (s.type === "condition" || s.type === "switch" || s.type === "response" || s.type === "note") return s;
            const bad = forbiddenNext.get(s.id);
            if (!bad || !s.next_step_id || !bad.has(s.next_step_id)) return s;
            return { ...s, next_step_id: undefined };
        });
        onChange({ ...value, steps: nextSteps });
    }

    async function mapCurrentCanvasWithPipelex() {
        if (!workflowId) return;
        setPipelexMapOpen(true);
        setPipelexMapLoading(true);
        setPipelexMapResult(null);
        try {
            const result = await mapWorkflowToPipelex({
                workflowId,
                flow_config: value,
            });
            setPipelexMapResult(result);
        } catch (error) {
            setPipelexMapResult({
                ok: false,
                method: "",
                methodPath: "",
                stdout: "",
                stderr: "",
                error: error instanceof Error ? error.message : String(error),
            });
        } finally {
            setPipelexMapLoading(false);
        }
    }

    async function generateCurrentCanvasWithPipelex() {
        if (!workflowId || !pipelexGeneratePrompt.trim()) return;
        if (htmlTemplateGenerateInvalid) {
            setPipelexGenerateError(
                selectedHtmlTemplate
                    ? "Template HTML statique : aucune variable Mike detectee. Retourne dans Atelier et enregistre-le comme template Canvas, ou ajoute des placeholders comme {{{risk_table_html}}}."
                    : "Selectionne un template HTML du projet avant de generer ce Canvas.",
            );
            return;
        }
        setPipelexGenerateLoading(true);
        setPipelexGenerateError("");
        try {
            const result = await generateWorkflowWithPipelex({
                workflowId,
                prompt: pipelexGeneratePrompt,
                allowed_tools: pipelexGenerateAllowedTools,
                docx_template_id: hasDocxTool(pipelexGenerateAllowedTools) ? selectedDocxTemplateId : undefined,
                html_template_document_id: hasHtmlTemplateTool(pipelexGenerateAllowedTools) ? selectedHtmlTemplateId : undefined,
                html_template_project_id: hasHtmlTemplateTool(pipelexGenerateAllowedTools) ? selectedHtmlTemplateProjectId : undefined,
                html_template_zone_mapping: hasHtmlTemplateTool(pipelexGenerateAllowedTools) ? ensureHtmlZoneMapping() : undefined,
            });
            const nextFlow = result.flow_config as FlowConfig;
            if (hasDocxTool(pipelexGenerateAllowedTools) && selectedDocxTemplateId) {
                nextFlow.docx_template_id = selectedDocxTemplateId;
            }
            if (hasHtmlTemplateTool(pipelexGenerateAllowedTools) && selectedHtmlTemplateId) {
                nextFlow.html_template_document_id = selectedHtmlTemplateId;
                nextFlow.html_template_project_id = selectedHtmlTemplateProjectId;
                nextFlow.html_template_zone_mapping = ensureHtmlZoneMapping();
            }
            onChange(nextFlow);
            setPipelexMapResult(result.pipelex);
            setPipelexMapOpen(true);
            setPipelexGenerateOpen(false);
        } catch (error) {
            setPipelexGenerateError(error instanceof Error ? error.message : String(error));
        } finally {
            setPipelexGenerateLoading(false);
        }
    }

    async function editCurrentCanvasWithPipelex() {
        if (!workflowId || !pipelexEditInstruction.trim()) return;
        setPipelexEditLoading(true);
        setPipelexEditError("");
        setPipelexEditPreview(null);
        try {
            const result = await editWorkflowWithPipelex({
                workflowId,
                instruction: pipelexEditInstruction,
                flow_config: value,
                preview_only: true,
                allowed_tools: pipelexEditAllowedTools,
                docx_template_id: value.docx_template_id,
                html_template_document_id: value.html_template_document_id,
                html_template_project_id: selectedHtmlTemplateProjectId,
                html_template_zone_mapping: value.html_template_zone_mapping,
            });
            setPipelexEditPreview(result);
        } catch (error) {
            setPipelexEditError(error instanceof Error ? error.message : String(error));
        } finally {
            setPipelexEditLoading(false);
        }
    }

    async function applyPipelexEditPreview() {
        if (!workflowId || !pipelexEditPreview?.pipelex.method.trim()) return;
        setPipelexEditApplying(true);
        setPipelexEditError("");
        try {
            const result = await editWorkflowWithPipelex({
                workflowId,
                method: pipelexEditPreview.pipelex.method,
                flow_config: value,
                docx_template_id: value.docx_template_id,
                html_template_document_id: value.html_template_document_id,
                html_template_project_id: selectedHtmlTemplateProjectId,
                html_template_zone_mapping: value.html_template_zone_mapping,
            });
            const nextFlow = result.flow_config as FlowConfig;
            if (value.docx_template_id && !nextFlow.docx_template_id) nextFlow.docx_template_id = value.docx_template_id;
            if (value.html_template_document_id && !nextFlow.html_template_document_id) nextFlow.html_template_document_id = value.html_template_document_id;
            if (value.html_template_project_id && !nextFlow.html_template_project_id) nextFlow.html_template_project_id = value.html_template_project_id;
            onChange(nextFlow);
            setPipelexMapResult(result.pipelex);
            setPipelexMapOpen(true);
            setPipelexEditOpen(false);
            setPipelexEditTemplateLocked(false);
            setPipelexEditInstruction("");
            setPipelexEditPreview(null);
        } catch (error) {
            setPipelexEditError(error instanceof Error ? error.message : String(error));
        } finally {
            setPipelexEditApplying(false);
        }
    }

    async function auditPipelexModels() {
        if (!workflowId) return;
        setModelAuditOpen(true);
        setModelAuditLoading(true);
        setModelAuditError("");
        setModelAuditResult(null);
        try {
            const result = await auditWorkflowPipelexModels({
                workflowId,
                flow_config: value,
            });
            setModelAuditResult(result);
            setModelAuditSelections(Object.fromEntries(result.items.map((item) => [
                item.pipe_id,
                {
                    enabled: item.apply && item.suggested_model !== item.current_model,
                    model: item.suggested_model,
                },
            ])));
        } catch (error) {
            setModelAuditError(error instanceof Error ? error.message : String(error));
        } finally {
            setModelAuditLoading(false);
        }
    }

    function updateModelAuditSelection(pipeId: string, patch: Partial<{ enabled: boolean; model: string }>) {
        setModelAuditSelections((current) => ({
            ...current,
            [pipeId]: {
                enabled: current[pipeId]?.enabled ?? false,
                model: current[pipeId]?.model ?? modelAuditResult?.items.find((item) => item.pipe_id === pipeId)?.suggested_model ?? DEFAULT_PROMPT_MODEL_ID,
                ...patch,
            },
        }));
    }

    async function applyPipelexModelAudit() {
        if (!workflowId || !modelAuditResult) return;
        const changes = modelAuditResult.items
            .map((item) => ({
                pipe_id: item.pipe_id,
                model: modelAuditSelections[item.pipe_id]?.model ?? item.suggested_model,
                enabled: modelAuditSelections[item.pipe_id]?.enabled ?? false,
                current_model: item.current_model,
            }))
            .filter((item) => item.enabled && item.model && item.model !== item.current_model)
            .map((item) => ({ pipe_id: item.pipe_id, model: item.model }));
        if (!changes.length) {
            setModelAuditError("Aucun changement selectionne.");
            return;
        }
        setModelAuditApplying(true);
        setModelAuditError("");
        try {
            const result = await applyWorkflowPipelexModels({
                workflowId,
                flow_config: value,
                changes,
            });
            const nextFlow = result.flow_config as FlowConfig;
            onChange(nextFlow);
            setPipelexMapResult(result.pipelex);
            setPipelexMapOpen(true);
            setModelAuditOpen(false);
        } catch (error) {
            setModelAuditError(error instanceof Error ? error.message : String(error));
        } finally {
            setModelAuditApplying(false);
        }
    }

    async function generateTemplateDraft() {
        if (!templatePrompt.trim()) return;
        setTemplateBusy(true);
        setDocxTemplateError("");
        setTemplatePreview(null);
        try {
            const template = await generateDocxAnalysisTemplate({ prompt: templatePrompt });
            setTemplateDraft(template);
        } catch (error) {
            setDocxTemplateError(error instanceof Error ? error.message : String(error));
        } finally {
            setTemplateBusy(false);
        }
    }

    async function iterateTemplateDraft() {
        if (!templateDraft || !templateInstruction.trim()) return;
        setTemplateBusy(true);
        setDocxTemplateError("");
        setTemplatePreview(null);
        try {
            const template = await iterateDocxAnalysisTemplate({
                templateId: templateDraft.id,
                template: templateDraft,
                instruction: templateInstruction,
            });
            setTemplateDraft(template);
            setTemplateInstruction("");
        } catch (error) {
            setDocxTemplateError(error instanceof Error ? error.message : String(error));
        } finally {
            setTemplateBusy(false);
        }
    }

    async function previewTemplateDraft() {
        const template = templateDraft ?? selectedDocxTemplate;
        if (!template) return;
        setTemplateBusy(true);
        setDocxTemplateError("");
        try {
            const preview = await previewDocxAnalysisTemplate({
                templateId: template.id,
                template: templateDraft ?? undefined,
            });
            setTemplatePreview(preview.sections);
        } catch (error) {
            setDocxTemplateError(error instanceof Error ? error.message : String(error));
        } finally {
            setTemplateBusy(false);
        }
    }

    async function saveTemplateDraft() {
        if (!templateDraft) return;
        setTemplateBusy(true);
        setDocxTemplateError("");
        try {
            const saved = await saveDocxAnalysisTemplate({ templateId: templateDraft.id, template: templateDraft });
            setDocxTemplates((current) => [saved, ...current.filter((template) => template.id !== saved.id)]);
            setSelectedDocxTemplateId(saved.id);
            setTemplateDraft(saved);
        } catch (error) {
            setDocxTemplateError(error instanceof Error ? error.message : String(error));
        } finally {
            setTemplateBusy(false);
        }
    }

    function updateStepTitle(stepId: string, title: string) {
        const current = steps.find((s) => s.id === stepId);
        if (!current) return;
        setStep({ ...current, title });
    }

    function updateStepSubtitle(stepId: string, subtitle: string) {
        const current = steps.find((s) => s.id === stepId);
        if (!current) return;
        if (current.type === "note") {
            setStep({
                ...current,
                config: { ...(current.config ?? {}), text: subtitle },
            });
            return;
        }
        setStep({
            ...current,
            config: { ...(current.config ?? {}), subtitle: subtitle || undefined },
        });
    }

    function updateNotePosition(stepId: string, x: number, y: number) {
        const current = steps.find((s) => s.id === stepId);
        if (!current || current.type !== "note") return;
        setStep({
            ...current,
            config: { ...(current.config ?? {}), canvas_x: Math.round(x), canvas_y: Math.round(y) },
        });
    }

    function updateNoteAngle(stepId: string, angle: number) {
        const current = steps.find((s) => s.id === stepId);
        if (!current || current.type !== "note") return;
        const normalized = Math.max(-180, Math.min(180, Math.round(angle)));
        setStep({
            ...current,
            config: { ...(current.config ?? {}), angle: normalized },
        });
    }

    function beginInlineEdit(node: CanvasNode, field: "title" | "subtitle") {
        setSelectedId(node.id);
        setInlineDraft(field === "title" ? node.title : node.subtitle ?? "");
        setInlineEdit({ id: node.id, field });
    }

    function commitInlineEdit() {
        if (!inlineEdit) return;
        const draft = inlineDraft.trim();
        if (draft) {
            if (inlineEdit.field === "title") updateStepTitle(inlineEdit.id, inlineDraft);
            else updateStepSubtitle(inlineEdit.id, inlineDraft);
        }
        setInlineEdit(null);
        setInlineDraft("");
    }

    function cancelInlineEdit() {
        setInlineEdit(null);
        setInlineDraft("");
    }

    function addStandalone(type: FlowStepType) {
        const next = defaultStep(type);
        onChange({ ...value, steps: [...steps, next] });
        setSelectedId(next.id);
        setMenuId(null);
    }

    function addNoteElement(shape: "note" | "arrow") {
        const next: FlowStep = {
            id: makeId("note"),
            type: "note",
            title: "Note",
            config: {
                text: shape === "arrow" ? "Flèche annotée..." : "Écrire une note...",
                shape,
                angle: shape === "arrow" ? 90 : 0,
                width: shape === "arrow" ? 280 : 280,
                font_size: 14,
                align: shape === "arrow" ? "center" : "left",
                variant: "boxed",
                stroke_width: 2,
                stroke_style: "solid",
                visual_color: "slate",
                visual_icon: "note",
            },
        };
        onChange({ ...value, steps: [...steps, next] });
        setSelectedId(next.id);
        setMenuId(null);
    }

    function addBelow(sourceId: string, type: FlowStepType) {
        const source = steps.find((s) => s.id === sourceId);
        if (!source) return;
        const next = defaultStep(type);
        if (source.type !== "condition" && source.type !== "switch" && source.type !== "response" && source.type !== "note") {
            const updatedSource = { ...source, next_step_id: next.id };
            const nextSteps = steps.map((s) => (s.id === source.id ? updatedSource : s));
            onChange({ ...value, steps: [...nextSteps, next] });
        } else {
            onChange({ ...value, steps: [...steps, next] });
        }
        setSelectedId(next.id);
        setMenuId(null);
    }

    function addConnectedResponse(sourceId: string) {
        const source = steps.find((s) => s.id === sourceId);
        if (!source || source.type === "condition" || source.type === "switch" || source.type === "parallel" || source.type === "response" || source.type === "note") return;
        const response = defaultStep("response");
        const nextSteps = steps.map((s) => (s.id === source.id ? { ...s, next_step_id: response.id } : s));
        onChange({ ...value, steps: [...nextSteps, response] });
        setSelectedId(response.id);
        setMenuId(null);
    }

    function splitWithCondition(sourceId: string) {
        const source = steps.find((s) => s.id === sourceId);
        if (!source || source.type === "condition" || source.type === "switch" || source.type === "parallel" || source.type === "response" || source.type === "note") return;
        const conditionId = makeId("condition");
        const condition: FlowStep = {
            id: conditionId,
            type: "condition",
            title: "Condition",
            config: {
                var: source.type === "selection" ? source.config?.var ?? "Selection" : "Selection",
                equals: "Option A",
            },
        };
        const updatedSource = { ...source, next_step_id: conditionId };
        const nextSteps = steps.map((s) => (s.id === source.id ? updatedSource : s));
        onChange({ ...value, steps: [...nextSteps, condition] });
        setSelectedId(conditionId);
        setEditingId(conditionId);
        setMenuId(null);
    }

    function convertStepType(stepId: string, nextType: FlowStepType) {
        const current = steps.find((s) => s.id === stepId);
        if (!current || current.type === nextType) return;
        const visual = {
            subtitle: current.config?.subtitle,
            visual_color: current.config?.visual_color,
            visual_icon: current.config?.visual_icon,
        };
        const keepNext = "next_step_id" in current ? current.next_step_id : undefined;
        const title = current.title || stepLabel(current);
        let next: FlowStep;

        if (nextType === "note") {
            next = {
                id: current.id,
                type: "note",
                title,
                config: {
                    ...visual,
                    text: current.type === "note" ? current.config?.text ?? "" : current.config?.subtitle ?? stepSubtitle(current) ?? "",
                    shape: current.type === "note" ? current.config?.shape ?? "note" : "note",
                    visual_color: current.config?.visual_color ?? "amber",
                    visual_icon: "note",
                },
            };
        } else if (nextType === "documents") {
            next = { id: current.id, type: "documents", title, next_step_id: keepNext, config: visual };
        } else if (nextType === "selection") {
            const choices =
                current.type === "switch"
                    ? (current.config?.cases ?? []).map((c) => c.value).filter(Boolean)
                    : ["Option A", "Option B", "Option C"];
            next = {
                id: current.id,
                type: "selection",
                title,
                next_step_id: keepNext,
                config: { ...visual, prompt: current.type === "selection" ? current.config?.prompt : "Select one option.", var: "Selection", choices },
            };
        } else if (nextType === "condition") {
            const firstCase = current.type === "switch" ? current.config?.cases?.[0] : undefined;
            next = {
                id: current.id,
                type: "condition",
                title,
                config: {
                    ...visual,
                    var:
                        current.type === "selection"
                            ? current.config?.var ?? "Selection"
                            : current.type === "switch"
                              ? current.config?.var ?? "Selection"
                              : "Selection",
                    equals: firstCase?.value ?? "Option A",
                    if_true_step_id: firstCase?.step_id,
                    if_false_step_id: current.type === "switch" ? current.config?.default_step_id : undefined,
                },
            };
        } else if (nextType === "switch") {
            const selectionChoices = current.type === "selection" ? current.config?.choices ?? [] : [];
            const conditionCase =
                current.type === "condition"
                    ? [{ value: current.config?.equals ?? "Option A", step_id: current.config?.if_true_step_id }]
                    : [];
            next = {
                id: current.id,
                type: "switch",
                title,
                config: {
                    ...visual,
                    var:
                        current.type === "selection"
                            ? current.config?.var ?? "Selection"
                            : current.type === "condition"
                              ? current.config?.var ?? "Selection"
                              : "Selection",
                    cases: selectionChoices.length
                        ? selectionChoices.map((choice) => ({ value: choice }))
                        : conditionCase.length
                          ? conditionCase
                          : [{ value: "Option A" }, { value: "Option B" }, { value: "Option C" }],
                    default_step_id: current.type === "condition" ? current.config?.if_false_step_id : undefined,
                },
            };
        } else if (nextType === "parallel") {
            next = {
                id: current.id,
                type: "parallel",
                title,
                next_step_id: keepNext,
                config: { ...visual, branch_step_ids: current.type === "parallel" ? current.config?.branch_step_ids ?? [] : [] },
            };
        } else if (nextType === "prompt") {
            next = {
                id: current.id,
                type: "prompt",
                title,
                next_step_id: keepNext,
                config: {
                    ...visual,
                    prompt_md: current.type === "prompt" ? current.config?.prompt_md ?? "" : "{{documents}}",
                    output_var: current.type === "prompt" ? current.config?.output_var ?? "answer" : "answer",
                    model: current.type === "prompt" ? current.config?.model ?? DEFAULT_PROMPT_MODEL_ID : DEFAULT_PROMPT_MODEL_ID,
                },
            };
        } else {
            next = {
                id: current.id,
                type: "response",
                title,
                config: {
                    ...visual,
                    source_var: current.type === "prompt" ? current.config?.output_var ?? "answer" : current.type === "response" ? current.config?.source_var ?? "final" : "final",
                },
            };
        }

        const nextSteps = steps.map((s) => (s.id === stepId ? next : s));
        onChange({ ...value, steps: nextSteps });
        setSelectedId(stepId);
        setEditingId(stepId);
    }

    function addSwitchFromStep(sourceId: string) {
        const source = steps.find((s) => s.id === sourceId);
        if (!source || source.type === "condition" || source.type === "switch" || source.type === "parallel" || source.type === "response" || source.type === "note") return;
        const switchId = makeId("switch");
        const choices = source.type === "selection" ? source.config?.choices ?? [] : ["Option A", "Option B", "Option C"];
        const variable = source.type === "selection" ? source.config?.var ?? "Selection" : "Selection";
        const switchStep: FlowStep = {
            id: switchId,
            type: "switch",
            title: "Switch",
            config: {
                var: variable,
                cases: choices.length
                    ? choices.map((choice) => ({ value: choice }))
                    : [{ value: "Option A" }, { value: "Option B" }, { value: "Option C" }],
            },
        };
        const updatedSource = { ...source, next_step_id: switchId };
        const nextSteps = steps.map((s) => (s.id === source.id ? updatedSource : s));
        onChange({ ...value, steps: [...nextSteps, switchStep] });
        setSelectedId(switchId);
        setEditingId(switchId);
        setMenuId(null);
    }

    function removeStep(stepId: string) {
        const stepToRemove = steps.find((s) => s.id === stepId);
        const removeIds = new Set<string>([stepId]);

        if (stepToRemove?.type === "condition" || stepToRemove?.type === "switch" || stepToRemove?.type === "parallel") {
            const children =
                stepToRemove.type === "condition"
                    ? [
                          stepToRemove.config?.if_true_step_id?.trim(),
                          stepToRemove.config?.if_false_step_id?.trim(),
                      ].filter((id): id is string => !!id)
                    : stepToRemove.type === "parallel"
                      ? (stepToRemove.config?.branch_step_ids ?? []).map((id) => id.trim()).filter((id): id is string => !!id)
                    : [
                          ...(stepToRemove.config?.cases ?? []).map((c) => c.step_id?.trim()),
                          stepToRemove.config?.default_step_id?.trim(),
                      ].filter((id): id is string => !!id);
            const byId = new Map(steps.map((s) => [s.id, s]));

            for (const rootId of children) {
                const stack = [rootId];
                while (stack.length) {
                    const currentId = stack.pop();
                    if (!currentId || removeIds.has(currentId)) continue;
                    const current = byId.get(currentId);
                    if (!current) continue;
                    removeIds.add(currentId);

                    if (current.type === "condition") {
                        const trueId = current.config?.if_true_step_id?.trim();
                        const falseId = current.config?.if_false_step_id?.trim();
                        if (trueId) stack.push(trueId);
                        if (falseId) stack.push(falseId);
                    }
                    if (current.type === "switch") {
                        for (const c of current.config?.cases ?? []) {
                            if (c.step_id?.trim()) stack.push(c.step_id.trim());
                        }
                        if (current.config?.default_step_id?.trim()) stack.push(current.config.default_step_id.trim());
                    }
                    if (current.type === "parallel") {
                        for (const id of current.config?.branch_step_ids ?? []) {
                            if (id.trim()) stack.push(id.trim());
                        }
                    }
                    if ("next_step_id" in current && current.next_step_id?.trim()) {
                        stack.push(current.next_step_id.trim());
                    }
                }
            }
        }

        const nextSteps = steps
            .filter((s) => !removeIds.has(s.id))
            .map((s) => {
                if (s.type === "condition") {
                    const cfg = { ...(s.config ?? {}) };
                    if (cfg.if_true_step_id && removeIds.has(cfg.if_true_step_id)) cfg.if_true_step_id = undefined;
                    if (cfg.if_false_step_id && removeIds.has(cfg.if_false_step_id)) cfg.if_false_step_id = undefined;
                    return { ...s, config: cfg };
                }
                if (s.type === "switch") {
                    const cfg = { ...(s.config ?? {}) };
                    cfg.cases = (cfg.cases ?? []).map((c) =>
                        c.step_id && removeIds.has(c.step_id) ? { ...c, step_id: undefined } : c,
                    );
                    if (cfg.default_step_id && removeIds.has(cfg.default_step_id)) cfg.default_step_id = undefined;
                    return { ...s, config: cfg };
                }
                if (s.type === "parallel") {
                    const cfg = { ...(s.config ?? {}) };
                    cfg.branch_step_ids = (cfg.branch_step_ids ?? []).filter((id) => !removeIds.has(id));
                    if (s.next_step_id && removeIds.has(s.next_step_id)) return { ...s, next_step_id: undefined, config: cfg };
                    return { ...s, config: cfg };
                }
                if (s.type === "response" || s.type === "note") return s;
                if (s.next_step_id && removeIds.has(s.next_step_id)) return { ...s, next_step_id: undefined };
                return s;
            });
        onChange({ ...value, steps: nextSteps });
        setSelectedId(nextSteps[0]?.id ?? null);
        setMenuId(null);
    }

    function onCanvasMouseDown(e: React.MouseEvent) {
        const target = e.target as HTMLElement;
        // Middle-click drag should pan even when starting on a node (except interactive controls),
        // and it must not trigger browser autoscroll.
        if (e.button === 1) {
            if (target.closest("button, a, input, textarea, select")) return;
        } else if (e.button === 0) {
            if (target.closest("[data-node]")) return;
        } else {
            return;
        }
        e.preventDefault();
        setDragging(true);
        panStartRef.current = { x: e.clientX, y: e.clientY, vx: viewport.x, vy: viewport.y };
    }

    function onCanvasMouseMove(e: React.MouseEvent) {
        if (draggingAnnotation) {
            const rect = canvasRef.current?.getBoundingClientRect();
            if (!rect) return;
            const worldX = (e.clientX - rect.left - viewport.x) / viewport.scale;
            const worldY = (e.clientY - rect.top - viewport.y) / viewport.scale;
            updateNotePosition(
                draggingAnnotation.id,
                draggingAnnotation.originX + worldX - draggingAnnotation.startX,
                draggingAnnotation.originY + worldY - draggingAnnotation.startY,
            );
            return;
        }
        const start = panStartRef.current;
        if (!dragging || !start) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        setViewport((v) => ({ ...v, x: start.vx + dx, y: start.vy + dy }));
    }

    function stopDrag() {
        setDragging(false);
        setDraggingAnnotation(null);
        panStartRef.current = null;
    }

    function applyWheelZoom(clientX: number, clientY: number, deltaY: number) {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        const px = clientX - rect.left;
        const py = clientY - rect.top;
        const delta = deltaY < 0 ? 1.08 : 0.92;
        setViewport((v) => {
            const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * delta));
            const worldX = (px - v.x) / v.scale;
            const worldY = (py - v.y) / v.scale;
            const nx = px - worldX * nextScale;
            const ny = py - worldY * nextScale;
            return { x: nx, y: ny, scale: nextScale };
        });
    }

    useEffect(() => {
        const el = canvasRef.current;
        if (!el) return;
        const handler = (e: WheelEvent) => {
            // Prevent page scroll while zooming the canvas.
            e.preventDefault();
            applyWheelZoom(e.clientX, e.clientY, e.deltaY);
        };
        el.addEventListener("wheel", handler, { passive: false });
        return () => el.removeEventListener("wheel", handler as any);
    }, [canvasRef]);

    const maxX = Math.max(...graph.nodes.map((n) => n.x), 0);
    const minY = Math.min(...graph.nodes.map((n) => n.y), 0);
    const maxY = Math.max(...graph.nodes.map((n) => n.y), 0);
    const canvasHeight = PAD_Y * 2 + (maxY - minY + 5) * GAP_Y + CARD_H + 120;
    const canvasWidth = PAD_X * 2 + (maxX + 1) * GAP_X + CARD_W + 240;

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3">
                <div>
                    <p className="text-sm font-semibold text-gray-800">{tr("flow.canvas.title")}</p>
                    <p className="text-xs text-gray-500">{tr("flow.canvas.hint")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" aria-label="Zoom arrière" title="Zoom arrière" onClick={() => setViewport((v) => ({ ...v, scale: Math.max(MIN_SCALE, v.scale - 0.1) }))} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-gray-200 text-xs text-gray-700 hover:bg-gray-50">
                        <Minus className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => setViewport({ x: 0, y: 0, scale: 1 })} className="inline-flex h-8 shrink-0 items-center rounded-md border border-gray-200 px-2.5 text-xs text-gray-700 hover:bg-gray-50">
                        {tr("flow.canvas.reset_view")}
                    </button>
                    <button type="button" aria-label="Zoom avant" title="Zoom avant" onClick={() => setViewport((v) => ({ ...v, scale: Math.min(MAX_SCALE, v.scale + 0.1) }))} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-gray-200 text-xs text-gray-700 hover:bg-gray-50">
                        <Plus className="h-3.5 w-3.5" />
                    </button>
                    {workflowId && (
                        <>
                            <button
                                type="button"
                                onClick={() => void auditPipelexModels()}
                                className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50"
                            >
                                <Sparkles className="h-3.5 w-3.5" />
                                Optimiser les modeles API
                            </button>
                            <button
                                type="button"
                                disabled={htmlTemplatesLoading && !value.html_template_document_id && !selectedHtmlTemplateId}
                                onClick={() => openHtmlTemplateMappingConfigurator()}
                                className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                                title={value.html_template_document_id || selectedHtmlTemplateId ? "Configurer les zones HTML du template" : "Choisir un template HTML et configurer les zones"}
                            >
                                <FileText className="h-3.5 w-3.5" />
                                Modifier template
                            </button>
                            <button
                                type="button"
                                onClick={() => setPipelexGenerateOpen(true)}
                                className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50"
                            >
                                <Sparkles className="h-3.5 w-3.5" />
                                Creer canvas
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setPipelexEditTemplateLocked(false);
                                    setPipelexEditOpen(true);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50"
                            >
                                <Sparkles className="h-3.5 w-3.5" />
                                Modifier Pipelex
                            </button>
                            <button
                                type="button"
                                onClick={() => void mapCurrentCanvasWithPipelex()}
                                className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50"
                            >
                                <Plug className="h-3.5 w-3.5" />
                                Mapper Pipelex
                            </button>
                        </>
                    )}
                    {!readOnly && (
                        <div ref={addBlockMenuRef} className="relative">
                            <button
                                type="button"
                                onClick={() => setAddBlockMenuOpen((open) => !open)}
                                className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                <Plus className="h-3.5 w-3.5" />
                                Ajouter un bloc
                            </button>
                            {addBlockMenuOpen && (
                                <div className="absolute right-0 top-full z-[90] mt-2 w-52 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-xl dark:border-white/10 dark:bg-[#242423]">
                                    {[
                                        { label: "Note", Icon: StickyNote, action: () => addNoteElement("note") },
                                        { label: "Fleche", Icon: Minus, action: () => addNoteElement("arrow") },
                                        { divider: true },
                                        { label: tr("flow.toolbar.add_selection"), Icon: ListChecks, action: () => addStandalone("selection") },
                                        { label: tr("flow.toolbar.condition"), Icon: GitBranch, action: () => addStandalone("condition") },
                                        { label: "Parallele", Icon: GitBranch, action: () => addStandalone("parallel") },
                                        { label: tr("flow.toolbar.add_prompt"), Icon: Sparkles, action: () => addStandalone("prompt") },
                                        { label: tr("flow.toolbar.add_response"), Icon: MessageSquare, action: () => addStandalone("response") },
                                    ].map((item, index) => {
                                        if ("divider" in item) {
                                            return <div key={`divider-${index}`} className="my-1 h-px bg-gray-100 dark:bg-white/10" />;
                                        }
                                        const Icon = item.Icon;
                                        return (
                                            <button
                                                key={item.label}
                                                type="button"
                                                onClick={() => {
                                                    item.action();
                                                    setAddBlockMenuOpen(false);
                                                }}
                                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                            >
                                                <Icon className="h-3.5 w-3.5" />
                                                {item.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                    {false && !readOnly && (
                        <>
                            <button type="button" onClick={() => addNoteElement("note")} className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                <StickyNote className="h-3.5 w-3.5" />
                                Note
                            </button>
                            <button type="button" onClick={() => addNoteElement("arrow")} className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                Flèche
                            </button>
                        </>
                    )}
                    {false && !readOnly && (
                        <>
                            <button type="button" onClick={() => addStandalone("selection")} className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                {tr("flow.toolbar.add_selection")}
                            </button>
                            <button type="button" onClick={() => addStandalone("condition")} className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                <GitBranch className="h-3 w-3" />
                                {tr("flow.toolbar.condition")}
                            </button>
                            <button type="button" onClick={() => addStandalone("parallel")} className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                <GitBranch className="h-3 w-3" />
                                Parallèle
                            </button>
                            <button type="button" onClick={() => addStandalone("prompt")} className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                {tr("flow.toolbar.add_prompt")}
                            </button>
                            <button type="button" onClick={() => addStandalone("response")} className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                {tr("flow.toolbar.add_response")}
                            </button>
                        </>
                    )}
                </div>
            </div>

            <div
                ref={canvasRef}
                className={`flow-canvas relative h-[72vh] select-none overflow-hidden rounded-2xl border border-gray-200 bg-white ${dragging || draggingAnnotation ? "cursor-grabbing" : "cursor-grab"}`}
                onMouseDown={onCanvasMouseDown}
                onMouseMove={onCanvasMouseMove}
                onMouseUp={stopDrag}
                onMouseLeave={stopDrag}
                onAuxClick={(e) => {
                    if (e.button === 1) e.preventDefault();
                }}
                style={{
                    backgroundImage: "radial-gradient(circle at 1px 1px, rgba(156,163,175,0.28) 1px, transparent 0)",
                    backgroundSize: "20px 20px",
                    backgroundColor: "#fafafa",
                    overscrollBehavior: "contain",
                }}
            >
                <div
                    className="absolute left-0 top-0"
                    style={{
                        width: canvasWidth,
                        height: canvasHeight,
                        transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`,
                        transformOrigin: "0 0",
                    }}
                >
                    <svg className="absolute inset-0 h-full w-full pointer-events-none">
                        {graph.edges.map((edge, idx) => {
                            const a = nodesById.get(edge.from);
                            const b = nodesById.get(edge.to);
                            if (!a || !b) return null;
                            const { path, labelX, labelY } = edgePath(a, b, minY);
                            return (
                                <g key={`${edge.from}-${edge.to}-${idx}`}>
                                    <path d={path} stroke="#b6becd" strokeWidth="1.8" fill="none" />
                                    {edge.label ? (
                                        <text
                                            x={labelX}
                                            y={labelY}
                                            textAnchor="middle"
                                            fontSize="12"
                                            fill="#6b7280"
                                            stroke="var(--flow-canvas-bg)"
                                            strokeWidth="7"
                                            strokeLinejoin="round"
                                            paintOrder="stroke"
                                        >
                                            {edge.label}
                                        </text>
                                    ) : null}
                                </g>
                            );
                        })}
                    </svg>

                    {graph.nodes.map((node) => {
                        const left = PAD_X + node.x * GAP_X;
                        const top = PAD_Y + (node.y - minY + 2) * GAP_Y;
                        const selectedNode = node.id === selectedId;
                        const NodeIcon = iconFor(node.visualIcon);
                        const isNote = node.kind === "note";
                        const noteArrow = isNote && node.noteShape === "arrow";
                        if (isNote) {
                            const noteLeft = node.canvasX ?? left;
                            const noteTop = node.canvasY ?? top;
                            const noteAngle = node.noteAngle ?? 0;
                            const noteWidth = Math.max(180, Math.min(520, node.noteWidth ?? (noteArrow ? 280 : CARD_W)));
                            const noteFontSize = Math.max(11, Math.min(22, node.noteFontSize ?? 14));
                            const noteAlign = node.noteAlign ?? (noteArrow ? "center" : "left");
                            const noteVariant = node.noteVariant ?? (noteArrow ? "plain" : "boxed");
                            const strokeWidth = Math.max(1, Math.min(8, node.noteStrokeWidth ?? 2));
                            const strokeStyle = node.noteStrokeStyle ?? "solid";
                            const startAnnotationDrag = (e: React.MouseEvent) => {
                                const target = e.target as HTMLElement;
                                if (target.closest("button, input, textarea, select")) return;
                                e.preventDefault();
                                e.stopPropagation();
                                const rect = canvasRef.current?.getBoundingClientRect();
                                if (!rect) return;
                                const worldX = (e.clientX - rect.left - viewport.x) / viewport.scale;
                                const worldY = (e.clientY - rect.top - viewport.y) / viewport.scale;
                                setSelectedId(node.id);
                                setDraggingAnnotation({ id: node.id, startX: worldX, startY: worldY, originX: noteLeft, originY: noteTop });
                            };
                            return (
                                <div
                                    key={node.id}
                                    data-node="true"
                                    className={`absolute overflow-visible ${noteArrow ? "" : noteVariantClass(noteVariant)} ${
                                        selectedNode && !noteArrow ? "ring-2 ring-gray-900/10" : ""
                                    }`}
                                    style={{ left: noteLeft, top: noteTop, width: noteWidth, minHeight: noteArrow ? 86 : 96 }}
                                    onMouseDown={startAnnotationDrag}
                                >
                                    {noteArrow ? (
                                        <svg
                                            className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
                                            viewBox={`0 0 ${noteWidth} 86`}
                                            style={{ transform: `rotate(${noteAngle}deg)`, transformOrigin: `${noteWidth / 2}px 43px` }}
                                        >
                                            <defs>
                                                <marker id={`arrow-${node.id}`} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth">
                                                    <path d="M 0 0 L 8 4 L 0 8 z" fill="#374151" />
                                                </marker>
                                            </defs>
                                            <path
                                                d={`M 8 38 C ${noteWidth * 0.3} 10, ${noteWidth * 0.64} 10, ${noteWidth - 22} 38`}
                                                stroke="#374151"
                                                strokeWidth={strokeWidth}
                                                strokeDasharray={arrowDashArray(strokeStyle)}
                                                strokeLinecap="round"
                                                fill="none"
                                                markerEnd={`url(#arrow-${node.id})`}
                                            />
                                        </svg>
                                    ) : null}
                                    {!readOnly && (
                                        <div className="absolute right-2 top-2 z-50" ref={menuId === node.id ? menuRef : undefined}>
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setSelectedId(node.id);
                                                    setMenuId((prev) => (prev === node.id ? null : node.id));
                                                }}
                                                className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                                            >
                                                <MoreHorizontal className="h-4 w-4" />
                                            </button>
                                            {menuId === node.id && (
                                                <div className="absolute right-0 z-[200] mt-1 w-40 rounded-lg border border-gray-200 bg-white shadow-lg">
                                                    <button type="button" onClick={() => { setEditingId(node.id); setMenuId(null); }} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                        Modifier
                                                    </button>
                                                    <button type="button" onClick={() => removeStep(node.id)} className="w-full px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50">
                                                        Supprimer
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    <div className={`relative z-10 ${noteArrow ? "px-10 pb-2 pt-11" : "px-4 py-3 pr-10"}`}>
                                        {!readOnly && inlineEdit?.id === node.id && inlineEdit.field === "subtitle" ? (
                                            <textarea
                                                autoFocus
                                                rows={noteArrow ? 1 : 3}
                                                value={inlineDraft}
                                                placeholder={noteArrow ? "Texte..." : "Écrire une note..."}
                                                onMouseDown={(e) => e.stopPropagation()}
                                                onClick={(e) => e.stopPropagation()}
                                                onKeyDown={(e) => {
                                                    e.stopPropagation();
                                                    if (e.key === "Escape") cancelInlineEdit();
                                                }}
                                                onBlur={commitInlineEdit}
                                                onChange={(e) => setInlineDraft(e.target.value)}
                                                className={`${noteArrow ? "min-h-[24px]" : "min-h-[72px]"} flow-note-text block w-full resize-none rounded-sm border border-gray-700/30 bg-white/80 px-1 py-0 leading-relaxed text-gray-700 outline-none`}
                                                style={{ fontSize: noteFontSize, textAlign: noteAlign }}
                                            />
                                        ) : (
                                            <button
                                                type="button"
                                                disabled={readOnly}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (!readOnly) beginInlineEdit(node, "subtitle");
                                                }}
                                                className={`${noteArrow ? "min-h-[24px]" : "min-h-[72px]"} flow-note-text block w-full border-0 bg-transparent px-1 py-0 leading-relaxed text-gray-700 outline-none disabled:cursor-default`}
                                                style={{ fontSize: noteFontSize, textAlign: noteAlign }}
                                            >
                                                <span className="whitespace-pre-wrap">{node.subtitle || (noteArrow ? "Texte..." : "Écrire une note...")}</span>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        }
                        return (
                            <div
                                key={node.id}
                                data-node="true"
                                className={`absolute overflow-visible rounded-xl border bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${
                                    selectedNode ? "border-gray-900 ring-2 ring-gray-900/10" : "border-gray-200"
                                }`}
                                style={{ left, top, width: CARD_W, minHeight: CARD_H }}
                                onMouseDown={(e) => e.stopPropagation()}
                            >
                                <div
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => setSelectedId(node.id)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            setSelectedId(node.id);
                                        }
                                    }}
                                    className="w-full text-left px-4 pt-3 pb-2"
                                >
                                    <div className="flex items-start justify-between">
                                        <div className="flex min-w-0 flex-1 items-center gap-2">
                                            <span
                                                className={`inline-flex h-5 w-5 items-center justify-center rounded-md ${colorClass(node.visualColor)}`}
                                            >
                                                {node.visualIcon === "none" ? null : <NodeIcon className="h-3.5 w-3.5" />}
                                            </span>
                                            {!readOnly && inlineEdit?.id === node.id && inlineEdit.field === "title" ? (
                                                <input
                                                    autoFocus
                                                    value={inlineDraft}
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    onClick={(e) => e.stopPropagation()}
                                                    onKeyDown={(e) => {
                                                        e.stopPropagation();
                                                        if (e.key === "Enter") {
                                                            e.preventDefault();
                                                            commitInlineEdit();
                                                        }
                                                        if (e.key === "Escape") {
                                                            e.preventDefault();
                                                            cancelInlineEdit();
                                                        }
                                                    }}
                                                    onBlur={commitInlineEdit}
                                                    onChange={(e) => setInlineDraft(e.target.value)}
                                                    className="min-w-0 flex-1 rounded-sm border border-gray-700/40 bg-transparent px-1 py-0 text-[22px]/none font-medium tracking-tight text-gray-900 outline-none"
                                                />
                                            ) : (
                                                <button
                                                    type="button"
                                                    disabled={readOnly}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        if (!readOnly) beginInlineEdit(node, "title");
                                                    }}
                                                    className="min-w-0 flex-1 truncate border-0 bg-transparent px-1 py-0 text-left text-[22px]/none font-medium tracking-tight text-gray-900 outline-none disabled:cursor-default"
                                                >
                                                    {node.title}
                                                </button>
                                            )}
                                        </div>
                                        {!readOnly && (
                                            <div className="relative" ref={menuId === node.id ? menuRef : undefined}>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        setSelectedId(node.id);
                                                        setMenuId((prev) => (prev === node.id ? null : node.id));
                                                    }}
                                                    className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                                                >
                                                    <MoreHorizontal className="h-4 w-4" />
                                                </button>
                                                {menuId === node.id && (
                                                    <div className="absolute right-0 z-40 mt-1 w-56 rounded-lg border border-gray-200 bg-white shadow-lg">
                                                        <button type="button" onClick={() => { setEditingId(node.id); setMenuId(null); }} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            {tr("flow.menu.modify")}
                                                        </button>
                                                        <button type="button" onClick={() => addBelow(node.id, "prompt")} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            Ajouter une étape
                                                        </button>
                                                        <div className="border-t border-gray-100 py-1">
                                                            <div className="px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-gray-400">Ajouter un branchement</div>
                                                        <button type="button" onClick={() => splitWithCondition(node.id)} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                                Condition binaire
                                                            </button>
                                                            <button type="button" onClick={() => addSwitchFromStep(node.id)} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                                Switch multi-choix
                                                        </button>
                                                        </div>
                                                        <button type="button" onClick={() => addConnectedResponse(node.id)} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            Ajouter une sortie finale
                                                        </button>
                                                        <button type="button" onClick={() => { setEditingId(node.id); setMenuId(null); }} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            Connecter à un bloc existant
                                                        </button>
                                                        <button type="button" onClick={() => removeStep(node.id)} className="w-full px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50">
                                                            Supprimer
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    {!readOnly && inlineEdit?.id === node.id && inlineEdit.field === "subtitle" ? (
                                        <textarea
                                            autoFocus
                                            rows={2}
                                            value={inlineDraft}
                                            placeholder="Aucune description pour l'instant."
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onClick={(e) => e.stopPropagation()}
                                            onKeyDown={(e) => {
                                                e.stopPropagation();
                                                if (e.key === "Escape") cancelInlineEdit();
                                            }}
                                            onBlur={commitInlineEdit}
                                            onChange={(e) => setInlineDraft(e.target.value)}
                                            className="mt-2 block h-[38px] w-full resize-none rounded-sm border border-gray-700/30 bg-transparent px-1 py-0 text-[13px] text-gray-600 outline-none"
                                        />
                                    ) : (
                                        <button
                                            type="button"
                                            disabled={readOnly}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (!readOnly) beginInlineEdit(node, "subtitle");
                                            }}
                                            className="mt-2 block h-[38px] w-full border-0 bg-transparent px-1 py-0 text-left text-[13px] text-gray-600 outline-none disabled:cursor-default"
                                        >
                                            <span className="line-clamp-2">{node.subtitle || "Aucune description pour l'instant."}</span>
                                        </button>
                                    )}
                                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-2">
                                        <span className="inline-flex rounded-md bg-gray-100 px-2 py-1 text-[12px] font-medium text-gray-700">
                                            {node.intentLabel}
                                        </span>
                                        <span className="flex min-w-0 items-center gap-1.5">
                                            {(() => {
                                                const step = steps.find((s) => s.id === node.id);
                                                const label = step?.type === "prompt" ? modelLabel(step.config?.model) : null;
                                                return label ? (
                                                    <span className="max-w-[90px] truncate rounded-md border border-gray-100 bg-gray-50 px-1.5 py-0.5 text-[11px] text-gray-500">
                                                        {label}
                                                    </span>
                                                ) : null;
                                            })()}
                                            {node.technicalTag ? (
                                                <span className="truncate rounded-md bg-white px-1.5 py-0.5 text-[11px] text-gray-400">
                                                    {node.technicalTag}
                                                </span>
                                            ) : null}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {editing && (
                <div className="pointer-events-none fixed inset-0 z-[120] flex justify-end">
                    <aside className="flow-block-editor pointer-events-auto flex h-full w-full flex-col border-l border-gray-200 bg-white shadow-2xl sm:w-[460px]">
                        <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
                            <div className="flex min-w-0 items-center gap-3">
                                <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${colorClass(editing.config?.visual_color?.trim() || defaultVisualColor(editing.type))}`}>
                                    {(editing.config?.visual_icon ?? defaultVisualIcon(editing.type)) === "none" ? null : <EditingIcon className="h-4 w-4" />}
                                </span>
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-semibold text-gray-900">{editing.title || stepLabel(editing)}</p>
                                    <p className="mt-0.5 truncate text-xs text-gray-400">{stepLabel(editing)} · {editing.id}</p>
                                </div>
                            </div>
                            <button type="button" onClick={() => setEditingId(null)} className="rounded-md border border-gray-200 p-1.5 text-gray-500 hover:bg-gray-50">
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                            <div className="space-y-4">
                                <section className="rounded-xl border border-gray-200 bg-white p-4">
                                    <div className="mb-3 flex items-center justify-between gap-3">
                                        <div>
                                            <p className="text-sm font-semibold text-gray-900">Node</p>
                                            <p className="text-xs text-gray-400">Nom et résumé de la bulle.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setStyleOpen((open) => !open)}
                                            className="rounded-md border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-50"
                                        >
                                            Style
                                        </button>
                                    </div>
                                    <div className="space-y-3">
                                        <div>
                                            <label className="text-xs text-gray-500">{tr("flow.edit.title")}</label>
                                            <input
                                                disabled={readOnly}
                                                value={editing.title ?? ""}
                                                onChange={(e) => setStep({ ...editing, title: e.target.value })}
                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                            />
                                        </div>
                                        {editing.type === "note" ? (
                                            <>
                                                <div>
                                                    <label className="text-xs text-gray-500">Texte</label>
                                                    <textarea
                                                        disabled={readOnly}
                                                        value={editing.config?.text ?? ""}
                                                        onChange={(e) =>
                                                            setStep({
                                                                ...editing,
                                                                config: { ...(editing.config ?? {}), text: e.target.value },
                                                            })
                                                        }
                                                        className="mt-1 min-h-[90px] w-full resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-xs text-gray-500">Élément</label>
                                                    <div className="mt-1 grid grid-cols-2 gap-2">
                                                        {[
                                                            { label: "Note", value: "note" as const },
                                                            { label: "Flèche", value: "arrow" as const },
                                                        ].map((option) => (
                                                            <button
                                                                key={option.value}
                                                                type="button"
                                                                disabled={readOnly}
                                                                onClick={() =>
                                                                    setStep({
                                                                        ...editing,
                                                                        config: {
                                                                            ...(editing.config ?? {}),
                                                                            shape: option.value,
                                                                            align: option.value === "arrow" ? "center" : editing.config?.align ?? "left",
                                                                            variant: option.value === "arrow" ? "plain" : editing.config?.variant ?? "boxed",
                                                                            stroke_width: editing.config?.stroke_width ?? 2,
                                                                            stroke_style: editing.config?.stroke_style ?? "solid",
                                                                            angle: option.value === "arrow" ? editing.config?.angle ?? 90 : editing.config?.angle ?? 0,
                                                                        },
                                                                    })
                                                                }
                                                                className={`rounded-md border px-2 py-1.5 text-xs ${
                                                                    (editing.config?.shape ?? "note") === option.value
                                                                        ? "border-gray-900 bg-gray-50 text-gray-900"
                                                                        : "border-gray-200 text-gray-700 hover:bg-gray-50"
                                                                } disabled:opacity-50`}
                                                            >
                                                                {option.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                                {editing.config?.shape !== "arrow" ? (
                                                    <div className="grid grid-cols-2 gap-3">
                                                        <div>
                                                            <label className="text-xs text-gray-500">Style</label>
                                                            <select
                                                                disabled={readOnly}
                                                                value={editing.config?.variant ?? "boxed"}
                                                                onChange={(e) =>
                                                                    setStep({
                                                                        ...editing,
                                                                        config: { ...(editing.config ?? {}), variant: e.target.value as "plain" | "boxed" | "callout" },
                                                                    })
                                                                }
                                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                            >
                                                                <option value="plain">Simple</option>
                                                                <option value="boxed">Encadré</option>
                                                                <option value="callout">Important</option>
                                                            </select>
                                                        </div>
                                                        <div>
                                                            <label className="text-xs text-gray-500">Taille</label>
                                                            <select
                                                                disabled={readOnly}
                                                                value={editing.config?.font_size ?? 14}
                                                                onChange={(e) =>
                                                                    setStep({
                                                                        ...editing,
                                                                        config: { ...(editing.config ?? {}), font_size: Number(e.target.value) },
                                                                    })
                                                                }
                                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                            >
                                                                <option value={12}>Petit</option>
                                                                <option value={14}>Normal</option>
                                                                <option value={18}>Grand</option>
                                                            </select>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="grid grid-cols-2 gap-3">
                                                        <div>
                                                            <label className="text-xs text-gray-500">Direction</label>
                                                            <div className="mt-1 grid grid-cols-3 gap-1.5">
                                                                {[
                                                                    { label: "↑", value: -90 },
                                                                    { label: "→", value: 0 },
                                                                    { label: "↓", value: 90 },
                                                                ].map((option) => (
                                                                    <button
                                                                        key={option.value}
                                                                        type="button"
                                                                        disabled={readOnly}
                                                                        onClick={() => updateNoteAngle(editing.id, option.value)}
                                                                        className={`rounded-md border px-2 py-2 text-xs ${
                                                                            (editing.config?.angle ?? 90) === option.value
                                                                                ? "border-gray-900 bg-gray-50 text-gray-900"
                                                                                : "border-gray-200 text-gray-700 hover:bg-gray-50"
                                                                        } disabled:opacity-50`}
                                                                    >
                                                                        {option.label}
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        </div>
                                                        <div>
                                                            <label className="text-xs text-gray-500">Trait</label>
                                                            <select
                                                                disabled={readOnly}
                                                                value={editing.config?.stroke_style ?? "solid"}
                                                                onChange={(e) =>
                                                                    setStep({
                                                                        ...editing,
                                                                        config: {
                                                                            ...(editing.config ?? {}),
                                                                            stroke_style: e.target.value as "solid" | "dashed",
                                                                            stroke_width: e.target.value === "dashed" ? 2 : 2,
                                                                        },
                                                                    })
                                                                }
                                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                            >
                                                                <option value="solid">Plein</option>
                                                                <option value="dashed">Pointillé</option>
                                                            </select>
                                                        </div>
                                                    </div>
                                                )}
                                            </>
                                        ) : (
                                            <div>
                                                <label className="text-xs text-gray-500">Sous-titre</label>
                                                <input
                                                    disabled={readOnly}
                                                    value={editing.config?.subtitle ?? ""}
                                                    onChange={(e) =>
                                                        setStep({
                                                            ...editing,
                                                            config: { ...(editing.config ?? {}), subtitle: e.target.value || undefined },
                                                        })
                                                    }
                                                    placeholder="Résumé affiché sur la carte"
                                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                />
                                            </div>
                                        )}
                                        <div className="rounded-lg border border-gray-100 bg-gray-50/60 p-3">
                                            <div className="flex items-start gap-2">
                                                <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${colorClass(editing.config?.visual_color?.trim() || defaultVisualColor(editing.type))}`}>
                                                    {(editing.config?.visual_icon ?? defaultVisualIcon(editing.type)) === "none" ? null : <EditingIcon className="h-3.5 w-3.5" />}
                                                </span>
                                                <div className="min-w-0">
                                                    <p className="truncate text-sm font-medium text-gray-900">{editing.title || stepLabel(editing)}</p>
                                                    <p className="mt-1 line-clamp-2 text-xs text-gray-500">{editing.config?.subtitle || stepSubtitle(editing) || "Aucune description."}</p>
                                                </div>
                                            </div>
                                        </div>
                                        {styleOpen && (
                                            <div className="grid gap-3 rounded-lg border border-gray-100 p-3">
                                                <div>
                                                    <label className="text-xs text-gray-500">Couleur</label>
                                                    <div className="mt-1 flex flex-wrap gap-1.5">
                                                        {COLOR_OPTIONS.map((option) => (
                                                            <button
                                                                key={option.value}
                                                                type="button"
                                                                disabled={readOnly}
                                                                onClick={() =>
                                                                    setStep({
                                                                        ...editing,
                                                                        config: { ...(editing.config ?? {}), visual_color: option.value },
                                                                    })
                                                                }
                                                                className={`h-8 w-8 rounded-lg border transition-all ${option.className} ${
                                                                    (editing.config?.visual_color ?? defaultVisualColor(editing.type)) === option.value
                                                                        ? "border-gray-900 ring-2 ring-gray-900/10"
                                                                        : "border-gray-200 hover:border-gray-300"
                                                                }`}
                                                            />
                                                        ))}
                                                    </div>
                                                </div>
                                                <div>
                                                    <label className="text-xs text-gray-500">Pictogramme</label>
                                                    <div className="mt-1 flex flex-wrap gap-1.5">
                                                        {ICON_OPTIONS.map(({ value, label, Icon }) => (
                                                            <button
                                                                key={value}
                                                                type="button"
                                                                disabled={readOnly}
                                                                title={label}
                                                                onClick={() =>
                                                                    setStep({
                                                                        ...editing,
                                                                        config: { ...(editing.config ?? {}), visual_icon: value },
                                                                    })
                                                                }
                                                                className={`flex h-8 w-8 items-center justify-center rounded-lg border text-gray-600 transition-colors ${
                                                                    (editing.config?.visual_icon ?? defaultVisualIcon(editing.type)) === value
                                                                        ? "border-gray-900 bg-gray-100"
                                                                        : "border-gray-200 hover:bg-gray-50"
                                                                }`}
                                                            >
                                                                {value === "none" ? <span className="h-3 w-3 rounded-sm bg-current opacity-30" /> : <Icon className="h-4 w-4" />}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </section>

                                <section className="rounded-xl border border-gray-200 bg-white p-4">
                                    <div className="mb-3">
                                        <p className="text-sm font-semibold text-gray-900">Action</p>
                                        <p className="text-xs text-gray-400">Type d'opération exécutée par ce bloc.</p>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        {[
                                            { type: "documents" as const, label: "Documents", Icon: FileText },
                                            { type: "prompt" as const, label: "IA Prompt", Icon: Sparkles },
                                            { type: "selection" as const, label: "Sélection", Icon: ListChecks },
                                            { type: "condition" as const, label: "Condition", Icon: GitBranch },
                                            { type: "switch" as const, label: "Switch", Icon: GitBranch },
                                            { type: "parallel" as const, label: "ParallÃ¨le", Icon: GitBranch },
                                            { type: "response" as const, label: "Réponse", Icon: MessageSquare },
                                        ].map(({ type, label, Icon }) => (
                                            <button
                                                key={type}
                                                type="button"
                                                disabled={readOnly}
                                                onClick={() => convertStepType(editing.id, type)}
                                                title={editing.type === type ? "Type actuel" : `Transformer en ${label}`}
                                                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs ${
                                                    editing.type === type
                                                        ? "border-gray-900 bg-gray-50 text-gray-900"
                                                        : "border-gray-200 text-gray-600 hover:bg-gray-50"
                                                } disabled:cursor-not-allowed disabled:opacity-50`}
                                            >
                                                <Icon className="h-3.5 w-3.5" />
                                                {label}
                                            </button>
                                        ))}
                                        <button
                                            type="button"
                                            disabled
                                            title="Bientôt : Légifrance, OpenLégi et autres MCP"
                                            className="col-span-2 flex items-center justify-between rounded-lg border border-dashed border-gray-300 px-3 py-2 text-left text-xs text-gray-400"
                                        >
                                            <span className="inline-flex items-center gap-2">
                                                <Plug className="h-3.5 w-3.5" />
                                                Outil MCP
                                            </span>
                                            <span>Bientôt</span>
                                        </button>
                                    </div>
                                </section>

                                <section className="rounded-xl border border-gray-200 bg-white p-4">
                                    <div className="mb-3">
                                        <p className="text-sm font-semibold text-gray-900">Entrées</p>
                                        <p className="text-xs text-gray-400">Variables disponibles pour ce bloc.</p>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {variables.map((name) => (
                                            <button
                                                key={name}
                                                type="button"
                                                disabled={readOnly || editing.type !== "prompt"}
                                                onClick={() => {
                                                    if (editing.type !== "prompt") return;
                                                    const token = `{{${name}}}`;
                                                    const current = editing.config?.prompt_md ?? "";
                                                    setStep({
                                                        ...editing,
                                                        config: {
                                                            ...(editing.config ?? {}),
                                                            prompt_md: current ? `${current}\n${token}` : token,
                                                        },
                                                    });
                                                }}
                                                className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-2 py-1 font-mono text-xs text-gray-600 hover:bg-gray-100 disabled:cursor-default disabled:hover:bg-gray-50"
                                            >
                                                <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
                                                {`{{${name}}}`}
                                            </button>
                                        ))}
                                    </div>
                                </section>

                                <section className="rounded-xl border border-gray-200 bg-white p-4">
                                    <div className="mb-3">
                                        <p className="text-sm font-semibold text-gray-900">Configuration</p>
                                        <p className="text-xs text-gray-400">Paramètres propres à ce type de bloc.</p>
                                    </div>
                                    <div className="space-y-3">
                                        {editing.type === "selection" && (
                                            <>
                                                <div>
                                                    <label className="text-xs text-gray-500">{tr("flow.edit.question")}</label>
                                                    <input
                                                        disabled={readOnly}
                                                        value={editing.config?.prompt ?? ""}
                                                        onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), prompt: e.target.value } })}
                                                        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-xs text-gray-500">{tr("flow.edit.choices_comma")}</label>
                                                    <input
                                                        disabled={readOnly}
                                                        value={choiceDraft}
                                                        onChange={(e) => {
                                                            const nextDraft = e.target.value;
                                                            setChoiceDraft(nextDraft);
                                                            setStep({
                                                                ...editing,
                                                                config: {
                                                                    ...(editing.config ?? {}),
                                                                    choices: nextDraft.split(",").map((x) => x.trim()).filter(Boolean),
                                                                },
                                                            });
                                                        }}
                                                        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                    />
                                                </div>
                                                <button
                                                    type="button"
                                                    disabled={readOnly}
                                                    onClick={() => addSwitchFromStep(editing.id)}
                                                    className="inline-flex w-fit items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                                                >
                                                    <GitBranch size={14} />
                                                    Créer un Switch depuis les choix
                                                </button>
                                            </>
                                        )}

                                        {editing.type === "condition" && (
                                            <>
                                                <div>
                                                    <label className="text-xs text-gray-500">Variable à tester</label>
                                                    <input
                                                        disabled={readOnly}
                                                        value={editing.config?.var ?? ""}
                                                        onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), var: e.target.value } })}
                                                        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-xs text-gray-500">Valeur attendue</label>
                                                    <input
                                                        disabled={readOnly}
                                                        value={editing.config?.equals ?? ""}
                                                        onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), equals: e.target.value } })}
                                                        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                    />
                                                </div>
                                            </>
                                        )}

                                        {editing.type === "switch" && (
                                            <div>
                                                <label className="text-xs text-gray-500">Variable à router</label>
                                                <input
                                                    disabled={readOnly}
                                                    value={editing.config?.var ?? ""}
                                                    onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), var: e.target.value } })}
                                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                />
                                            </div>
                                        )}

                                        {editing.type === "parallel" && (
                                            <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50/60 px-3 py-3 text-xs text-gray-500">
                                                Ce bloc lance ses branches en parallele avec Pipelex, puis continue vers le bloc suivant.
                                            </div>
                                        )}

                                        {editing.type === "prompt" && (
                                            <>
                                                <div>
                                                    <label className="text-xs text-gray-500">Instruction IA</label>
                                                    <textarea
                                                        disabled={readOnly}
                                                        value={editing.config?.prompt_md ?? ""}
                                                        onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), prompt_md: e.target.value } })}
                                                        className="mt-1 min-h-[180px] w-full rounded-lg border border-gray-200 px-3 py-2 font-mono text-sm text-gray-800"
                                                    />
                                                </div>
                                                <div className="rounded-lg border border-gray-100 bg-gray-50/60 px-3 py-3">
                                                    <div className="mb-2">
                                                        <p className="text-xs font-medium text-gray-600">Modèle utilisé par ce bloc</p>
                                                        <p className="mt-0.5 text-[11px] text-gray-400">
                                                            GPT-5.5 pour le normal, GPT-5.4 Mini pour les petites tâches.
                                                        </p>
                                                    </div>
                                                    <div className="flex items-center justify-between gap-2">
                                                        <ModelToggle
                                                            value={editing.config?.model ?? DEFAULT_MODEL_ID}
                                                            onChange={(model) =>
                                                                setStep({
                                                                    ...editing,
                                                                    config: { ...(editing.config ?? {}), model },
                                                                })
                                                            }
                                                            apiKeys={profile?.apiKeys}
                                                        />
                                                        {editing.config?.model && editing.config.model !== DEFAULT_PROMPT_MODEL_ID ? (
                                                            <button
                                                                type="button"
                                                                disabled={readOnly}
                                                                onClick={() =>
                                                                    setStep({
                                                                        ...editing,
                                                                        config: { ...(editing.config ?? {}), model: DEFAULT_PROMPT_MODEL_ID },
                                                                    })
                                                                }
                                                                className="rounded-md border border-gray-200 px-2.5 py-1.5 text-xs text-gray-600 hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                                                            >
                                                                GPT-5.5 par défaut
                                                            </button>
                                                        ) : (
                                                            <span className="rounded-md border border-dashed border-gray-200 px-2.5 py-1.5 text-xs text-gray-400">
                                                                Par défaut
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </>
                                        )}

                                        {editing.type === "documents" && (
                                            <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50/60 px-3 py-3 text-xs text-gray-500">
                                                Ce bloc lit les documents sélectionnés au lancement du canvas.
                                            </div>
                                        )}

                                        {editing.type === "response" && (
                                            <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50/60 px-3 py-3 text-xs text-gray-500">
                                                Ce bloc affiche une variable comme résultat final du run.
                                            </div>
                                        )}
                                    </div>
                                </section>

                                <section className="rounded-xl border border-gray-200 bg-white p-4">
                                    <div className="mb-3">
                                        <p className="text-sm font-semibold text-gray-900">Sortie</p>
                                        <p className="text-xs text-gray-400">Variable produite ou affichée par ce bloc.</p>
                                    </div>
                                    {editing.type === "prompt" && (
                                        <div>
                                            <label className="text-xs text-gray-500">Ce bloc produit</label>
                                            <input
                                                disabled={readOnly}
                                                value={editing.config?.output_var ?? ""}
                                                onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), output_var: e.target.value } })}
                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                            />
                                        </div>
                                    )}
                                    {editing.type === "selection" && (
                                        <div>
                                            <label className="text-xs text-gray-500">Réponse utilisateur → variable</label>
                                            <input
                                                disabled={readOnly}
                                                value={editing.config?.var ?? ""}
                                                onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), var: e.target.value } })}
                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                            />
                                        </div>
                                    )}
                                    {editing.type === "response" && (
                                        <div>
                                            <label className="text-xs text-gray-500">Affiche</label>
                                            <input
                                                disabled={readOnly}
                                                value={editing.config?.source_var ?? ""}
                                                onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), source_var: e.target.value } })}
                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                            />
                                        </div>
                                    )}
                                    {(editing.type === "condition" || editing.type === "switch" || editing.type === "parallel" || editing.type === "documents") && (
                                        <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50/60 px-3 py-3 text-xs text-gray-500">
                                            Ce type de bloc ne produit pas directement de variable texte.
                                        </div>
                                    )}
                                </section>

                                <section className="rounded-xl border border-gray-200 bg-white p-4">
                                    <div className="mb-3">
                                        <p className="text-sm font-semibold text-gray-900">Connexions</p>
                                        <p className="text-xs text-gray-400">Où envoyer l'exécution ensuite.</p>
                                    </div>
                                    {editing.type === "condition" ? (
                                        <div className="grid gap-3">
                                            <div>
                                                <label className="text-xs text-gray-500">{tr("flow.ui.true_branch")}</label>
                                                <select
                                                    disabled={readOnly}
                                                    value={editing.config?.if_true_step_id ?? ""}
                                                    onChange={(e) =>
                                                        setStep({
                                                            ...editing,
                                                            config: { ...(editing.config ?? {}), if_true_step_id: e.target.value || undefined },
                                                        })
                                                    }
                                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                >
                                                    <option value="">(linear fallback)</option>
                                                    {steps.filter((s) => s.id !== editing.id).map((s) => (
                                                        <option key={s.id} value={s.id}>
                                                            {s.title || s.id}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="text-xs text-gray-500">{tr("flow.ui.false_branch")}</label>
                                                <select
                                                    disabled={readOnly}
                                                    value={editing.config?.if_false_step_id ?? ""}
                                                    onChange={(e) =>
                                                        setStep({
                                                            ...editing,
                                                            config: { ...(editing.config ?? {}), if_false_step_id: e.target.value || undefined },
                                                        })
                                                    }
                                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                >
                                                    <option value="">(linear fallback)</option>
                                                    {steps.filter((s) => s.id !== editing.id).map((s) => (
                                                        <option key={s.id} value={s.id}>
                                                            {s.title || s.id}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    ) : editing.type === "switch" ? (
                                        <div className="grid gap-3">
                                            <div>
                                                <label className="text-xs text-gray-500">Variable à lire</label>
                                                <input
                                                    disabled={readOnly}
                                                    value={editing.config?.var ?? ""}
                                                    onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), var: e.target.value } })}
                                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                />
                                            </div>
                                            {(editing.config?.cases ?? []).map((item, index) => (
                                                <div key={index} className="grid grid-cols-[1fr_1fr_auto] gap-2 rounded-lg border border-gray-100 p-2">
                                                    <div>
                                                        <label className="text-[11px] text-gray-500">Valeur</label>
                                                        <input
                                                            disabled={readOnly}
                                                            value={item.value}
                                                            onChange={(e) => {
                                                                const cases = [...(editing.config?.cases ?? [])];
                                                                cases[index] = { ...item, value: e.target.value };
                                                                setStep({ ...editing, config: { ...(editing.config ?? {}), cases } });
                                                            }}
                                                            className="mt-1 w-full rounded-md border border-gray-200 px-2 py-1.5 text-xs text-gray-800"
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="text-[11px] text-gray-500">Cible</label>
                                                        <select
                                                            disabled={readOnly}
                                                            value={item.step_id ?? ""}
                                                            onChange={(e) => {
                                                                const cases = [...(editing.config?.cases ?? [])];
                                                                cases[index] = { ...item, step_id: e.target.value || undefined };
                                                                setStep({ ...editing, config: { ...(editing.config ?? {}), cases } });
                                                            }}
                                                            className="mt-1 w-full rounded-md border border-gray-200 px-2 py-1.5 text-xs text-gray-800"
                                                        >
                                                            <option value="">Aucune</option>
                                                            {steps.filter((s) => s.id !== editing.id).map((s) => (
                                                                <option key={s.id} value={s.id}>
                                                                    {s.title || s.id}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        disabled={readOnly}
                                                        onClick={() => {
                                                            const cases = (editing.config?.cases ?? []).filter((_, i) => i !== index);
                                                            setStep({ ...editing, config: { ...(editing.config ?? {}), cases } });
                                                        }}
                                                        className="mt-5 flex h-7 w-7 items-center justify-center rounded-md text-red-500 hover:bg-red-50 disabled:text-gray-300"
                                                        title="Supprimer le cas"
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </button>
                                                </div>
                                            ))}
                                            <button
                                                type="button"
                                                disabled={readOnly}
                                                onClick={() => {
                                                    const cases = [...(editing.config?.cases ?? []), { value: "Nouvelle valeur" }];
                                                    setStep({ ...editing, config: { ...(editing.config ?? {}), cases } });
                                                }}
                                                className="rounded-lg border border-dashed border-gray-300 px-3 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50"
                                            >
                                                Ajouter un cas
                                            </button>
                                            <div>
                                                <label className="text-xs text-gray-500">Cible par défaut</label>
                                                <select
                                                    disabled={readOnly}
                                                    value={editing.config?.default_step_id ?? ""}
                                                    onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), default_step_id: e.target.value || undefined } })}
                                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                >
                                                    <option value="">(linear fallback)</option>
                                                    {steps.filter((s) => s.id !== editing.id).map((s) => (
                                                        <option key={s.id} value={s.id}>
                                                            {s.title || s.id}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    ) : editing.type === "parallel" ? (
                                        <div className="grid gap-3">
                                            <div className="grid gap-2">
                                                <label className="text-xs text-gray-500">Branches lancées en parallèle</label>
                                                {(editing.config?.branch_step_ids ?? []).map((branchId, index) => (
                                                    <div key={index} className="grid grid-cols-[1fr_auto] gap-2">
                                                        <select
                                                            disabled={readOnly}
                                                            value={branchId}
                                                            onChange={(e) => {
                                                                const branch_step_ids = [...(editing.config?.branch_step_ids ?? [])];
                                                                branch_step_ids[index] = e.target.value;
                                                                setStep({ ...editing, config: { ...(editing.config ?? {}), branch_step_ids } });
                                                            }}
                                                            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                        >
                                                            <option value="">Choisir un bloc</option>
                                                            {steps.filter((s) => s.id !== editing.id && s.type === "prompt").map((s) => (
                                                                <option key={s.id} value={s.id}>
                                                                    {s.title || s.id}
                                                                </option>
                                                            ))}
                                                        </select>
                                                        <button
                                                            type="button"
                                                            disabled={readOnly}
                                                            onClick={() => {
                                                                const branch_step_ids = (editing.config?.branch_step_ids ?? []).filter((_, i) => i !== index);
                                                                setStep({ ...editing, config: { ...(editing.config ?? {}), branch_step_ids } });
                                                            }}
                                                            className="flex h-10 w-10 items-center justify-center rounded-lg text-red-500 hover:bg-red-50 disabled:text-gray-300"
                                                            title="Supprimer la branche"
                                                        >
                                                            <Trash2 className="h-4 w-4" />
                                                        </button>
                                                    </div>
                                                ))}
                                                <button
                                                    type="button"
                                                    disabled={readOnly}
                                                    onClick={() => {
                                                        const branch_step_ids = [...(editing.config?.branch_step_ids ?? []), ""];
                                                        setStep({ ...editing, config: { ...(editing.config ?? {}), branch_step_ids } });
                                                    }}
                                                    className="rounded-lg border border-dashed border-gray-300 px-3 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50"
                                                >
                                                    Ajouter une branche
                                                </button>
                                            </div>
                                            <div>
                                                <label className="text-xs text-gray-500">Continuer ensuite vers</label>
                                                <select
                                                    disabled={readOnly}
                                                    value={editing.next_step_id ?? ""}
                                                    onChange={(e) => setStep({ ...editing, next_step_id: e.target.value || undefined })}
                                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                                >
                                                    <option value="">(linear fallback)</option>
                                                    {steps.filter((s) => s.id !== editing.id).map((s) => (
                                                        <option key={s.id} value={s.id}>
                                                            {s.title || s.id}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>
                                    ) : editing.type === "response" ? (
                                        <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50/60 px-3 py-3 text-xs text-gray-500">
                                            Ce bloc termine l'affichage du résultat.
                                        </div>
                                    ) : editing.type === "note" ? (
                                        <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50/60 px-3 py-3 text-xs text-gray-500">
                                            Ce bloc est une annotation visuelle. Il n'est pas exécuté pendant le run.
                                        </div>
                                    ) : (
                                        <select
                                            disabled={readOnly}
                                            value={editing.next_step_id ?? ""}
                                            onChange={(e) => setStep({ ...editing, next_step_id: e.target.value || undefined })}
                                            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-800"
                                        >
                                            <option value="">(linear fallback)</option>
                                            {steps
                                                .filter((s) => s.id !== editing.id)
                                                .filter((s) => !forbiddenNext.get(editing.id)?.has(s.id))
                                                .map((s) => (
                                                    <option key={s.id} value={s.id}>
                                                        {s.title || s.id}
                                                    </option>
                                                ))}
                                        </select>
                                    )}
                                </section>
                            </div>
                        </div>
                    </aside>
                </div>
            )}
            {pipelexMapOpen && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs">
                    <div className="flex max-h-[82vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
                        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
                            <div>
                                <p className="text-sm font-medium text-gray-800">Mapping Pipelex</p>
                                {pipelexMapResult && (
                                    <p className={pipelexMapResult.ok ? "text-xs text-emerald-600" : "text-xs text-red-600"}>
                                        {pipelexMapResult.ok ? "Bundle valide" : "Bundle invalide"}
                                    </p>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setPipelexMapOpen(false)}
                                className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
                            >
                                Fermer
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto p-5">
                            {pipelexMapLoading ? (
                                <p className="text-sm text-gray-400">Validation Pipelex...</p>
                            ) : pipelexMapResult?.error ? (
                                <pre className="whitespace-pre-wrap rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700">
                                    {pipelexMapResult.error}
                                </pre>
                            ) : (
                                <div className="space-y-3">
                                    {pipelexMapResult?.methodPath && (
                                        <p className="text-xs text-gray-400">{pipelexMapResult.methodPath}</p>
                                    )}
                                    <pre className="max-h-[58vh] overflow-auto whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-800">
                                        {pipelexMapResult?.method || ""}
                                    </pre>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
            {modelAuditOpen && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs">
                    <div className="flex max-h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#1f1f1e]">
                        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3 dark:border-white/10">
                            <div>
                                <p className="text-sm font-medium text-gray-800 dark:text-neutral-100">Optimiser les modeles API</p>
                                <p className="text-xs text-gray-400 dark:text-neutral-500">
                                    Scan des bulles Pipelex et proposition de downgrade sans trop perdre en qualite.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setModelAuditOpen(false)}
                                className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                Fermer
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-auto p-5">
                            {modelAuditLoading ? (
                                <div className="rounded-xl border border-gray-100 bg-gray-50 p-4 text-sm text-gray-500 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-400">
                                    Audit en cours...
                                </div>
                            ) : modelAuditError && !modelAuditResult ? (
                                <pre className="whitespace-pre-wrap rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-100">
                                    {modelAuditError}
                                </pre>
                            ) : modelAuditResult ? (
                                <div className="space-y-4">
                                    <div className="grid gap-3 sm:grid-cols-4">
                                        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                            <p className="text-[11px] text-gray-400 dark:text-neutral-500">Bulles IA</p>
                                            <p className="text-lg font-semibold text-gray-900 dark:text-neutral-100">{modelAuditResult.summary.total_pipes}</p>
                                        </div>
                                        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                            <p className="text-[11px] text-gray-400 dark:text-neutral-500">Reductions proposees</p>
                                            <p className="text-lg font-semibold text-gray-900 dark:text-neutral-100">{modelAuditResult.summary.proposed_changes}</p>
                                        </div>
                                        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                            <p className="text-[11px] text-gray-400 dark:text-neutral-500">Source audit</p>
                                            <p className="text-sm font-semibold text-gray-900 dark:text-neutral-100">
                                                {modelAuditResult.source === "api" ? `API (${modelAuditResult.audit_model})` : "Heuristique locale"}
                                            </p>
                                        </div>
                                        <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                            <p className="text-[11px] text-gray-400 dark:text-neutral-500">Modeles actuels</p>
                                            <p className="text-xs font-medium text-gray-900 dark:text-neutral-100">{modelAuditResult.summary.current_models.join(", ")}</p>
                                        </div>
                                    </div>
                                    <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-white/10">
                                        <div className="grid grid-cols-[44px_minmax(160px,1.1fr)_150px_170px_90px_minmax(220px,1.2fr)] border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-500">
                                            <div className="px-3 py-2">Go</div>
                                            <div className="px-3 py-2">Bulle</div>
                                            <div className="px-3 py-2">Actuel</div>
                                            <div className="px-3 py-2">Propose</div>
                                            <div className="px-3 py-2">Risque</div>
                                            <div className="px-3 py-2">Pourquoi</div>
                                        </div>
                                        {modelAuditResult.items.map((item) => {
                                            const selection = modelAuditSelections[item.pipe_id] ?? {
                                                enabled: item.apply && item.suggested_model !== item.current_model,
                                                model: item.suggested_model,
                                            };
                                            const modelOptions = MODELS.filter((model) =>
                                                (CANVAS_OPENAI_MODEL_IDS as readonly string[]).includes(model.id) ||
                                                model.id === item.current_model ||
                                                model.id === selection.model,
                                            );
                                            const riskClass =
                                                item.risk_level === "low"
                                                    ? "text-emerald-700 dark:text-emerald-300"
                                                    : item.risk_level === "medium"
                                                      ? "text-amber-700 dark:text-amber-300"
                                                      : "text-red-700 dark:text-red-300";
                                            return (
                                                <div
                                                    key={item.pipe_id}
                                                    className="grid grid-cols-[44px_minmax(160px,1.1fr)_150px_170px_90px_minmax(220px,1.2fr)] border-b border-gray-100 text-xs last:border-b-0 dark:border-white/10"
                                                >
                                                    <div className="flex items-center px-3 py-3">
                                                        <input
                                                            type="checkbox"
                                                            checked={selection.enabled}
                                                            onChange={(event) => updateModelAuditSelection(item.pipe_id, { enabled: event.target.checked })}
                                                            className="h-4 w-4"
                                                        />
                                                    </div>
                                                    <div className="min-w-0 px-3 py-3">
                                                        <p className="truncate font-medium text-gray-900 dark:text-neutral-100">{item.description || item.pipe_id}</p>
                                                        <p className="truncate text-[11px] text-gray-400 dark:text-neutral-500">{item.pipe_id}</p>
                                                    </div>
                                                    <div className="px-3 py-3 font-mono text-[11px] text-gray-700 dark:text-neutral-300">{item.current_model}</div>
                                                    <div className="px-3 py-2">
                                                        <select
                                                            value={selection.model}
                                                            onChange={(event) => updateModelAuditSelection(item.pipe_id, {
                                                                model: event.target.value,
                                                                enabled: event.target.value !== item.current_model,
                                                            })}
                                                            className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                                        >
                                                            {modelOptions.map((model) => (
                                                                <option key={model.id} value={model.id}>
                                                                    {model.label}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                    <div className={`px-3 py-3 font-medium ${riskClass}`}>{item.risk_level}</div>
                                                    <div className="px-3 py-3 text-gray-600 dark:text-neutral-400">{item.reason}</div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    {modelAuditError && (
                                        <pre className="whitespace-pre-wrap rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-100">
                                            {modelAuditError}
                                        </pre>
                                    )}
                                </div>
                            ) : null}
                        </div>
                        <div className="flex items-center justify-between border-t border-gray-100 px-5 py-3 dark:border-white/10">
                            <p className="text-[11px] text-gray-400 dark:text-neutral-500">
                                Les changements appliques reecrivent uniquement les lignes model des PipeLLM et revalident le bundle.
                            </p>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => void auditPipelexModels()}
                                    disabled={modelAuditLoading || modelAuditApplying}
                                    className="rounded-md border border-gray-200 px-3 py-2 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                >
                                    Relancer scan
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void applyPipelexModelAudit()}
                                    disabled={modelAuditLoading || modelAuditApplying || !modelAuditResult}
                                    className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                >
                                    {modelAuditApplying ? "Application..." : "Appliquer selection"}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {pipelexGenerateOpen && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs">
                    <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-[92rem] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#1f1f1e]">
                        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3 dark:border-white/10">
                            <div>
                                <p className="text-sm font-medium text-gray-800 dark:text-neutral-100">Creer un canvas</p>
                                <p className="text-xs text-gray-400 dark:text-neutral-500">Decris la carte de workflow de A a Z.</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setPipelexGenerateOpen(false)}
                                className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                Fermer
                            </button>
                        </div>
                        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden p-5 lg:grid-cols-[minmax(0,1fr)_680px]">
                            <div className="min-h-0 space-y-3 overflow-auto pr-1">
                                <textarea
                                    value={pipelexGeneratePrompt}
                                    onChange={(event) => setPipelexGeneratePrompt(event.target.value)}
                                    className="min-h-40 w-full resize-y rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-800 outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:placeholder:text-neutral-600 dark:focus:border-white/25"
                                    placeholder="Ex: Cree un canvas pour analyser un contrat. L'utilisateur choisit resume, risques ou clauses importantes. Chaque branche doit lire les documents et produire une reponse claire."
                                />
                                <CanvasToolSelector
                                    value={pipelexGenerateAllowedTools}
                                    onChange={setPipelexGenerateAllowedTools}
                                    disabled={pipelexGenerateLoading}
                                />
                                {hasDocxTool(pipelexGenerateAllowedTools) && (
                                    <div className="rounded-lg border border-gray-100 bg-gray-50/70 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                    <div className="mb-2 flex items-center justify-between gap-3">
                                        <div>
                                            <p className="text-xs font-medium text-gray-700 dark:text-neutral-200">Template DOCX</p>
                                            <p className="text-[11px] text-gray-400 dark:text-neutral-500">
                                                Le Canvas devra produire le JSON attendu par ce rendu SafeDOCX.
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={pipelexGenerateLoading}
                                            onClick={() => setTemplateGeneratorOpen((open) => !open)}
                                            className="shrink-0 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                        >
                                            {templateGeneratorOpen ? "Masquer" : "Generer un template"}
                                        </button>
                                    </div>
                                    <select
                                        value={selectedDocxTemplateId}
                                        disabled={pipelexGenerateLoading || docxTemplatesLoading}
                                        onChange={(event) => setSelectedDocxTemplateId(event.target.value)}
                                        className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:focus:border-white/25"
                                    >
                                        {docxTemplates.map((template) => (
                                            <option key={template.id} value={template.id}>
                                                {template.title}
                                            </option>
                                        ))}
                                    </select>
                                    {selectedDocxTemplate && (
                                        <p className="mt-2 text-[11px] text-gray-500 dark:text-neutral-500">
                                            {selectedDocxTemplate.description} ({templateSummary(selectedDocxTemplate)})
                                        </p>
                                    )}
                                    {templateGeneratorOpen && (
                                        <div className="mt-3 space-y-2 border-t border-gray-200 pt-3 dark:border-white/10">
                                            <textarea
                                                value={templatePrompt}
                                                onChange={(event) => setTemplatePrompt(event.target.value)}
                                                className="min-h-20 w-full resize-y rounded-md border border-gray-200 bg-white p-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:placeholder:text-neutral-600 dark:focus:border-white/25"
                                                placeholder="Ex: note cabinet avec verdict, tableau des risques, clauses a negocier, citations et annexe."
                                            />
                                            <div className="flex flex-wrap gap-2">
                                                <button
                                                    type="button"
                                                    disabled={templateBusy || !templatePrompt.trim()}
                                                    onClick={() => void generateTemplateDraft()}
                                                    className="rounded-md bg-gray-900 px-2.5 py-1.5 text-[11px] font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                                >
                                                    Generer
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={templateBusy || !templateDraft}
                                                    onClick={() => void previewTemplateDraft()}
                                                    className="rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-200"
                                                >
                                                    Actualiser apercu
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={templateBusy || !templateDraft}
                                                    onClick={() => void saveTemplateDraft()}
                                                    className="rounded-md border border-gray-900 bg-white px-2.5 py-1.5 text-[11px] font-medium text-gray-900 disabled:opacity-40 dark:border-white/20 dark:bg-white/10 dark:text-neutral-100"
                                                >
                                                    Sauvegarder
                                                </button>
                                            </div>
                                            {templateDraft && (
                                                <div className="space-y-2 rounded-md border border-gray-200 bg-white p-2 dark:border-white/10 dark:bg-[#181817]">
                                                    <div>
                                                        <p className="text-xs font-medium text-gray-800 dark:text-neutral-100">{templateDraft.title}</p>
                                                        <p className="text-[11px] text-gray-500 dark:text-neutral-500">{templateDraft.description}</p>
                                                    </div>
                                                    <textarea
                                                        value={templateInstruction}
                                                        onChange={(event) => setTemplateInstruction(event.target.value)}
                                                        className="min-h-16 w-full resize-y rounded-md border border-gray-200 bg-white p-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-100 dark:placeholder:text-neutral-600 dark:focus:border-white/25"
                                                        placeholder="Iterer: mets le tableau avant, style cabinet, ajoute citations..."
                                                    />
                                                    <button
                                                        type="button"
                                                        disabled={templateBusy || !templateInstruction.trim()}
                                                        onClick={() => void iterateTemplateDraft()}
                                                        className="rounded-md border border-gray-200 px-2.5 py-1.5 text-[11px] font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200"
                                                    >
                                                        Iterer
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    </div>
                                )}
                                {hasHtmlTemplateTool(pipelexGenerateAllowedTools) && (
                                    <div className="rounded-lg border border-gray-100 bg-gray-50/70 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                        <div className="mb-2">
                                            <p className="text-xs font-medium text-gray-700 dark:text-neutral-200">Template HTML projet</p>
                                            <p className="text-[11px] text-gray-400 dark:text-neutral-500">
                                                Pipelex produira un JSON, Mike remplira ce HTML de facon deterministe.
                                            </p>
                                        </div>
                                        <div className="grid gap-2 sm:grid-cols-2">
                                            <select
                                                value={selectedHtmlTemplateProjectId}
                                                disabled={pipelexGenerateLoading || htmlTemplatesLoading}
                                                onChange={(event) => setSelectedHtmlTemplateProjectId(event.target.value)}
                                                className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:focus:border-white/25"
                                            >
                                                {projects.map((project) => (
                                                    <option key={project.id} value={project.id}>
                                                        {project.name}
                                                    </option>
                                                ))}
                                            </select>
                                            <select
                                                value={selectedHtmlTemplateId}
                                                disabled={pipelexGenerateLoading || htmlTemplatesLoading || htmlTemplates.length === 0}
                                                onChange={(event) => {
                                                    setSelectedHtmlTemplateId(event.target.value);
                                                    const nextTemplate = htmlTemplates.find((template) => template.id === event.target.value) ?? null;
                                                    const zoneMapping = nextTemplate?.zones?.length
                                                        ? Object.fromEntries(nextTemplate.zones.map((zone) => [zone.id, {
                                                            role: defaultRoleForZone(zone),
                                                            format: defaultFormatForZone(zone),
                                                            instruction: "",
                                                            disabled: false,
                                                        }]))
                                                        : undefined;
                                                    onChange({
                                                        ...value,
                                                        html_template_document_id: event.target.value || undefined,
                                                        html_template_project_id: selectedHtmlTemplateProjectId || undefined,
                                                        html_template_zone_mapping: zoneMapping,
                                                    });
                                                }}
                                                className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:focus:border-white/25"
                                            >
                                                {htmlTemplates.length === 0 ? (
                                                    <option value="">Aucun fichier .html</option>
                                                ) : (
                                                    htmlTemplates.map((template) => (
                                                        <option key={template.id} value={template.id}>
                                                            {template.filename}
                                                        </option>
                                                    ))
                                                )}
                                            </select>
                                        </div>
                                        {selectedHtmlTemplate && (
                                            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                                                <p className="text-[11px] text-gray-500 dark:text-neutral-500">
                                                    {selectedHtmlTemplateZones.length
                                                        ? `Zones: ${selectedHtmlTemplateZones.map((zone) => zone.id).join(", ")}`
                                                        : `Variables: ${selectedHtmlTemplateVariables.join(", ") || "aucune"}`}
                                                </p>
                                                {selectedHtmlTemplateZones.length > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            ensureHtmlZoneMapping();
                                                            setHtmlTemplateMappingOpen(true);
                                                        }}
                                                        className="rounded-md border border-gray-200 px-2.5 py-1.5 text-[11px] font-medium text-gray-700 hover:bg-white dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                                    >
                                                        Configurer la sortie HTML
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                        {selectedHtmlTemplate && !selectedHtmlTemplateHasVariables && (
                                            <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
                                                Ce fichier HTML est statique : il ne contient aucune variable Mike. Il serait rendu tel quel. Enregistre-le depuis Atelier comme template Canvas, ou ajoute des placeholders comme {"{{{risk_table_html}}}"}.
                                            </div>
                                        )}
                                        {htmlTemplateError && (
                                            <pre className="mt-2 whitespace-pre-wrap rounded-md border border-red-100 bg-red-50 p-2 text-[11px] text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">
                                                {htmlTemplateError}
                                            </pre>
                                        )}
                                    </div>
                                )}
                                {docxTemplateError && (
                                    <pre className="whitespace-pre-wrap rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">
                                        {docxTemplateError}
                                    </pre>
                                )}
                                {pipelexGenerateError && (
                                    <pre className="whitespace-pre-wrap rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700">
                                        {pipelexGenerateError}
                                    </pre>
                                )}
                                <div className="flex justify-end gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setPipelexGenerateOpen(false)}
                                        className="rounded-md border border-gray-200 px-3 py-2 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                    >
                                        Annuler
                                    </button>
                                    <button
                                        type="button"
                                        disabled={pipelexGenerateLoading || !pipelexGeneratePrompt.trim() || htmlTemplateGenerateInvalid}
                                        onClick={() => void generateCurrentCanvasWithPipelex()}
                                        className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        {pipelexGenerateLoading ? "Creation..." : "Generer"}
                                    </button>
                                </div>
                            </div>
                            {hasHtmlTemplateTool(pipelexGenerateAllowedTools) ? (
                                <HtmlTemplatePreview
                                    template={selectedHtmlTemplate}
                                    loading={htmlTemplatesLoading}
                                />
                            ) : (
                                <DocxTemplatePreview
                                    template={hasDocxTool(pipelexGenerateAllowedTools) ? previewTemplate : null}
                                    sections={hasDocxTool(pipelexGenerateAllowedTools) ? docxPreviewSections : []}
                                    loading={templateBusy}
                                />
                            )}
                        </div>
                    </div>
                </div>
            )}
            {htmlTemplateMappingOpen && (
                <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/35 p-4 backdrop-blur-xs">
                    <div className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#1f1f1e]">
                        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3 dark:border-white/10">
                            <div>
                                <p className="text-sm font-semibold text-gray-900 dark:text-neutral-100">Configurer la sortie HTML</p>
                                <p className="text-xs text-gray-500 dark:text-neutral-500">{selectedHtmlTemplate?.filename ?? "Choisis un template HTML"}</p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => void autoOptimizeHtmlZoneMapping()}
                                    disabled={htmlTemplateAutoMappingLoading || !workflowId || !selectedHtmlTemplateZones.length}
                                    className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 disabled:opacity-40 dark:border-emerald-300/30 dark:bg-emerald-400/10 dark:text-emerald-100"
                                >
                                    {htmlTemplateAutoMappingLoading ? "Auto-mapping..." : "Auto optimiser"}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => openPipelexEditFromHtmlTemplateConfig()}
                                    disabled={!selectedHtmlTemplate}
                                    className="rounded-md border border-gray-900 bg-gray-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-gray-800 dark:border-white/20 dark:bg-white dark:text-neutral-950"
                                >
                                    Reecrire le prompt Pipelex
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setHtmlTemplateMappingOpen(false)}
                                    className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                >
                                    Fermer
                                </button>
                            </div>
                        </div>
                        <div className="border-b border-gray-100 px-5 py-3 dark:border-white/10">
                            <div className="grid gap-2 md:grid-cols-[minmax(160px,0.8fr)_minmax(220px,1fr)_auto]">
                                <select
                                    value={selectedHtmlTemplateProjectId}
                                    disabled={htmlTemplatesLoading || pipelexGenerateLoading || pipelexEditLoading}
                                    onChange={(event) => setSelectedHtmlTemplateProjectId(event.target.value)}
                                    className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:focus:border-white/25"
                                >
                                    {projects.map((project) => (
                                        <option key={project.id} value={project.id}>
                                            {project.name}
                                        </option>
                                    ))}
                                </select>
                                <select
                                    value={selectedHtmlTemplateId}
                                    disabled={htmlTemplatesLoading || htmlTemplates.length === 0}
                                    onChange={(event) => applyHtmlTemplateSelection(event.target.value)}
                                    className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:focus:border-white/25"
                                >
                                    {htmlTemplates.length === 0 ? (
                                        <option value="">Aucun fichier .html</option>
                                    ) : (
                                        htmlTemplates.map((template) => (
                                            <option key={template.id} value={template.id}>
                                                {template.filename}
                                            </option>
                                        ))
                                    )}
                                </select>
                                <label className="inline-flex cursor-pointer items-center justify-center rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/[0.06]">
                                    Charger un .html
                                    <input
                                        type="file"
                                        accept=".html,text/html"
                                        disabled={htmlTemplatesLoading}
                                        onChange={(event) => {
                                            void loadHtmlTemplateFileForMapping(event.target.files?.[0] ?? null);
                                            event.currentTarget.value = "";
                                        }}
                                        className="sr-only"
                                    />
                                </label>
                            </div>
                            {htmlTemplateError && (
                                <pre className="mt-2 whitespace-pre-wrap rounded-md border border-red-100 bg-red-50 p-2 text-[11px] text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">
                                    {htmlTemplateError}
                                </pre>
                            )}
                            {htmlTemplateAutoMappingNote && !htmlTemplateError && (
                                <div className="mt-2 rounded-md border border-emerald-100 bg-emerald-50 p-2 text-[11px] text-emerald-800 dark:border-emerald-300/20 dark:bg-emerald-400/10 dark:text-emerald-100">
                                    {htmlTemplateAutoMappingNote}
                                </div>
                            )}
                        </div>
                        <div className="grid min-h-0 flex-1 gap-4 overflow-hidden p-4 lg:grid-cols-[420px_1fr]">
                            <div className="min-h-0 overflow-auto rounded-xl border border-gray-100 bg-gray-50/80 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                <p className="mb-2 text-xs font-medium text-gray-700 dark:text-neutral-200">Zones du template</p>
                                <div className="space-y-3">
                                    {selectedHtmlTemplateZones.map((zone) => {
                                        const mapping = value.html_template_zone_mapping?.[zone.id] ?? {
                                            role: defaultRoleForZone(zone),
                                            format: defaultFormatForZone(zone),
                                            instruction: "",
                                            disabled: false,
                                        };
                                        return (
                                            <div key={zone.id} className={`rounded-lg border p-3 ${mapping.disabled ? "border-red-200 bg-red-50/70 dark:border-red-400/20 dark:bg-red-400/10" : "border-gray-200 bg-white dark:border-white/10 dark:bg-[#181817]"}`}>
                                                <div className="mb-2 flex items-start justify-between gap-3">
                                                    <div className="min-w-0">
                                                        <p className="text-xs font-semibold text-gray-900 dark:text-neutral-100">
                                                            {zone.id} <span className="font-normal text-gray-400">- {zone.label}</span>
                                                        </p>
                                                        {zone.preview && <p className="mt-1 line-clamp-2 text-[11px] text-gray-500 dark:text-neutral-500">{zone.preview}</p>}
                                                        {mapping.disabled && (
                                                            <p className="mt-1 text-[11px] font-medium text-red-600 dark:text-red-300">
                                                                Bloc supprime au rendu HTML.
                                                            </p>
                                                        )}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => updateHtmlZoneMapping(zone.id, { disabled: !mapping.disabled })}
                                                        className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium ${
                                                            mapping.disabled
                                                                ? "border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50 dark:border-emerald-400/30 dark:bg-white/10 dark:text-emerald-200"
                                                                : "border-red-200 bg-white text-red-600 hover:bg-red-50 dark:border-red-400/30 dark:bg-white/10 dark:text-red-200"
                                                        }`}
                                                    >
                                                        {mapping.disabled ? "Reutiliser" : "Supprimer"}
                                                    </button>
                                                </div>
                                                <div className={`grid gap-2 sm:grid-cols-2 ${mapping.disabled ? "opacity-45" : ""}`}>
                                                    <label className="space-y-1">
                                                        <span className="text-[11px] text-gray-500 dark:text-neutral-500">Role</span>
                                                        <select
                                                            value={mapping.role}
                                                            disabled={mapping.disabled}
                                                            onChange={(event) => updateHtmlZoneMapping(zone.id, { role: event.target.value })}
                                                            className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-100"
                                                        >
                                                            {HTML_ZONE_ROLES.map((role) => (
                                                                <option key={role.value} value={role.value}>{role.label}</option>
                                                            ))}
                                                        </select>
                                                    </label>
                                                    <label className="space-y-1">
                                                        <span className="text-[11px] text-gray-500 dark:text-neutral-500">Format</span>
                                                        <select
                                                            value={mapping.format}
                                                            disabled={mapping.disabled}
                                                            onChange={(event) => updateHtmlZoneMapping(zone.id, { format: event.target.value })}
                                                            className="w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800 dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-100"
                                                        >
                                                            {HTML_ZONE_FORMATS.map((format) => (
                                                                <option key={format.value} value={format.value}>{format.label}</option>
                                                            ))}
                                                        </select>
                                                    </label>
                                                </div>
                                                <textarea
                                                    value={mapping.instruction ?? ""}
                                                    disabled={mapping.disabled}
                                                    onChange={(event) => updateHtmlZoneMapping(zone.id, { instruction: event.target.value })}
                                                    className={`mt-2 min-h-14 w-full resize-y rounded-md border border-gray-200 bg-white p-2 text-xs text-gray-800 outline-hidden dark:border-white/10 dark:bg-[#20201f] dark:text-neutral-100 ${mapping.disabled ? "opacity-45" : ""}`}
                                                    placeholder="Instruction optionnelle, ex: mettre l'angle avocat ici."
                                                />
                                            </div>
                                        );
                                    })}
                                    {!selectedHtmlTemplateZones.length && (
                                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
                                            {selectedHtmlTemplateVariables.length
                                                ? "Ce template contient encore d'anciennes variables, mais pas de zones neutres. Retourne dans Atelier, clique sur Ajouter variables Canvas, puis reenregistre le template."
                                                : "Ce template n'a pas encore de zones neutres. Retourne dans Atelier et clique sur Ajouter variables Canvas."}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <HtmlTemplatePreview template={selectedHtmlTemplate} loading={htmlTemplatesLoading} showZones />
                        </div>
                    </div>
                </div>
            )}
            {pipelexEditOpen && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs">
                    <div className={`flex max-h-[calc(100vh-2rem)] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#1f1f1e] ${pipelexEditPreview ? "max-w-7xl" : "max-w-4xl"}`}>
                        <div className="shrink-0 flex items-center justify-between border-b border-gray-100 px-5 py-3 dark:border-white/10">
                            <div>
                                <p className="text-sm font-medium text-gray-800 dark:text-neutral-100">Modifier Pipelex</p>
                                <p className="text-xs text-gray-400 dark:text-neutral-500">Genere une proposition, verifie le .mthds, puis applique seulement si c'est bon.</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setPipelexEditOpen(false);
                                    setPipelexEditPreview(null);
                                    setPipelexEditTemplateLocked(false);
                                }}
                                className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                Fermer
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-5">
                            <textarea
                                value={pipelexEditInstruction}
                                onChange={(event) => setPipelexEditInstruction(event.target.value)}
                                className="min-h-44 max-h-[44vh] w-full resize-y rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-800 outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:placeholder:text-neutral-600 dark:focus:border-white/25"
                                placeholder="Ex: transforme les trois analyses avocat/stratege/froussard en branches PipeParallel, puis ajoute une synthese finale qui consomme les trois sorties."
                            />
                            <CanvasToolSelector
                                value={pipelexEditAllowedTools}
                                onChange={setPipelexEditAllowedTools}
                                disabled={pipelexEditLoading || pipelexEditApplying}
                            />
                            {hasHtmlTemplateTool(pipelexEditAllowedTools) && (
                                <div className="rounded-lg border border-gray-100 bg-gray-50/70 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                    <p className="mb-2 text-xs font-medium text-gray-700 dark:text-neutral-200">Template HTML conserve</p>
                                    {pipelexEditTemplateLocked ? (
                                        <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300">
                                            <span className="font-medium text-gray-900 dark:text-neutral-100">
                                                {selectedHtmlTemplate?.filename ?? "Template HTML actif"}
                                            </span>
                                            <span className="ml-2 text-gray-400 dark:text-neutral-500">
                                                verrouille depuis la configuration HTML
                                            </span>
                                        </div>
                                    ) : (
                                        <div className="grid gap-2 sm:grid-cols-2">
                                            <select
                                                value={selectedHtmlTemplateProjectId}
                                                disabled={pipelexEditLoading || pipelexEditApplying || htmlTemplatesLoading}
                                                onChange={(event) => setSelectedHtmlTemplateProjectId(event.target.value)}
                                                className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:focus:border-white/25"
                                            >
                                                {projects.map((project) => (
                                                    <option key={project.id} value={project.id}>
                                                        {project.name}
                                                    </option>
                                                ))}
                                            </select>
                                            <select
                                                value={value.html_template_document_id ?? selectedHtmlTemplateId}
                                                disabled={pipelexEditLoading || pipelexEditApplying || htmlTemplatesLoading || htmlTemplates.length === 0}
                                                onChange={(event) => {
                                                    setSelectedHtmlTemplateId(event.target.value);
                                                    const nextTemplate = htmlTemplates.find((template) => template.id === event.target.value) ?? null;
                                                    const zoneMapping = nextTemplate?.zones?.length
                                                        ? Object.fromEntries(nextTemplate.zones.map((zone) => [zone.id, {
                                                            role: defaultRoleForZone(zone),
                                                            format: defaultFormatForZone(zone),
                                                            instruction: "",
                                                            disabled: false,
                                                        }]))
                                                        : undefined;
                                                    onChange({
                                                        ...value,
                                                        html_template_document_id: event.target.value || undefined,
                                                        html_template_project_id: selectedHtmlTemplateProjectId || undefined,
                                                        html_template_zone_mapping: zoneMapping,
                                                    });
                                                }}
                                                className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100 dark:focus:border-white/25"
                                            >
                                                {htmlTemplates.length === 0 ? (
                                                    <option value="">Aucun fichier .html</option>
                                                ) : (
                                                    htmlTemplates.map((template) => (
                                                        <option key={template.id} value={template.id}>
                                                            {template.filename}
                                                        </option>
                                                    ))
                                                )}
                                            </select>
                                        </div>
                                    )}
                                    {selectedHtmlTemplate && (
                                        <p className="mt-2 text-[11px] text-gray-500 dark:text-neutral-500">
                                            {selectedHtmlTemplateZones.length
                                                ? `Zones: ${selectedHtmlTemplateZones.map((zone) => zone.id).join(", ")}`
                                                : `Variables: ${selectedHtmlTemplateVariables.join(", ") || "aucune"}`}
                                        </p>
                                    )}
                                    {htmlTemplateEditInvalid && (
                                        <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
                                            Ce fichier HTML est statique : aucune variable Mike detectee. Il faut le re-sauvegarder depuis Atelier comme template Canvas avant de l'utiliser.
                                        </div>
                                    )}
                                </div>
                            )}
                            {pipelexEditError && (
                                <pre className="whitespace-pre-wrap rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700">
                                    {pipelexEditError}
                                </pre>
                            )}
                            {pipelexEditPreview && (
                                <div className="grid gap-3 lg:grid-cols-2">
                                    <div>
                                        <div className="mb-1 flex items-center justify-between">
                                            <p className="text-xs font-medium text-gray-600 dark:text-neutral-300">Avant</p>
                                            <span className="text-[11px] text-gray-400 dark:text-neutral-500">bundle actuel</span>
                                        </div>
                                        <pre className="max-h-[42vh] overflow-auto whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300">
                                            {pipelexEditPreview.current_method || ""}
                                        </pre>
                                    </div>
                                    <div>
                                        <div className="mb-1 flex items-center justify-between">
                                            <p className="text-xs font-medium text-gray-600 dark:text-neutral-300">Apres</p>
                                            <span className={pipelexEditPreview.pipelex.ok ? "text-[11px] text-emerald-600" : "text-[11px] text-red-600"}>
                                                {pipelexEditPreview.pipelex.ok ? "valide Pipelex" : "invalide"}
                                            </span>
                                        </div>
                                        <pre className="max-h-[42vh] overflow-auto whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300">
                                            {pipelexEditPreview.pipelex.method}
                                        </pre>
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="shrink-0 flex justify-end gap-2 border-t border-gray-100 bg-white px-5 py-3 dark:border-white/10 dark:bg-[#1f1f1e]">
                            <button
                                type="button"
                                onClick={() => {
                                    setPipelexEditOpen(false);
                                    setPipelexEditPreview(null);
                                    setPipelexEditTemplateLocked(false);
                                }}
                                className="rounded-md border border-gray-200 px-3 py-2 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                Annuler
                            </button>
                            {pipelexEditPreview && (
                                <button
                                    type="button"
                                    disabled={pipelexEditApplying || !pipelexEditPreview.pipelex.ok}
                                    onClick={() => void applyPipelexEditPreview()}
                                    className="rounded-md border border-gray-900 bg-white px-3 py-2 text-xs font-medium text-gray-900 disabled:opacity-40 dark:border-white/20 dark:bg-white/10 dark:text-neutral-100"
                                >
                                    {pipelexEditApplying ? "Application..." : "Appliquer"}
                                </button>
                            )}
                            <button
                                type="button"
                                disabled={pipelexEditLoading || !pipelexEditInstruction.trim()}
                                onClick={() => void editCurrentCanvasWithPipelex()}
                                className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                            >
                                {pipelexEditLoading ? "Generation..." : pipelexEditPreview ? "Regenerer une proposition" : "Previsualiser"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
