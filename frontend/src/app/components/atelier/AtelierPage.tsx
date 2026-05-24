"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImageIcon, Palette, WandSparkles } from "lucide-react";
import {
    checkAtelierHtmlTemplate,
    generateAtelierDocwowHtmlFromImage,
    generateAtelierStyleMoodboard,
    listProjects,
    optimizeAtelierPrompt,
    templateizeAtelierHtml,
    uploadProjectDocument,
    type AtelierMoodboardImage,
} from "@/app/lib/mikeApi";
import type { MikeProject } from "@/app/components/shared/types";

const DEFAULT_STYLE_PROMPT =
    "Note juridique premium, esprit LaTeX, titre sobre, date en haut a droite, auteur sous le titre, filet horizontal, corps en serif, sections numerotees, tableau des risques compact.";
const DEFAULT_STYLE_NOTES =
    "Serif elegante, marges genereuses, peu de couleurs, tableaux compacts, blocs de citation sobres.";

const IMAGE_PRESETS = [
    {
        id: "mid",
        label: "Mid",
        description: "gpt-image-1, qualite medium",
        model: "gpt-image-1",
        quality: "medium" as const,
    },
    {
        id: "premium",
        label: "Premium",
        description: "gpt-image-1, qualite high",
        model: "gpt-image-1",
        quality: "high" as const,
    },
];

const PROMPT_OPTIMIZER_MODELS = [
    { id: "__default", label: "Modele Mike par defaut" },
    { id: "gpt-5.4-mini", label: "GPT-5.4 mini" },
    { id: "gpt-5.5", label: "GPT-5.5" },
    { id: "gpt-5.4-nano", label: "GPT-5.4 nano" },
];

const OUTPUT_FORMATS = [
    { id: "a4", label: "A4", description: "Note, memo, analyse ou rapport court." },
    { id: "dashboard", label: "Dashboard", description: "Verdict, cartes, scores, tableaux." },
    { id: "mindmap", label: "Carte mentale", description: "Centre, branches, clusters." },
    { id: "slide_landscape", label: "Slide paysage", description: "Format 16:9 pour presentation." },
    { id: "letter", label: "Lettre / courrier", description: "Courrier formel avec objet et signature." },
] as const;

type AtelierOutputFormat = (typeof OUTPUT_FORMATS)[number]["id"];

function buildAtelierPreviewHtml(directionId: string, styleTitle: string) {
    const title = escapeHtml(styleTitle || "Titre de la note juridique");
    if (directionId === "cabinet_memo") {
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
</style></head><body><main class="page"><p class="kicker">Memo juridique</p><h1>${title}</h1><p class="meta">Client / Dossier / Date d'analyse</p><div class="rule"></div><section class="verdict"><span class="label">Verdict</span><strong>Renegocier les points prioritaires avant signature.</strong></section><h2>Points de vigilance</h2><p>Structure orientee decision, avec lecture rapide, recommandations et risques priorises.</p><h2>Tableau cabinet</h2><table><tr><th style="width:28%">Sujet</th><th style="width:18%">Priorite</th><th>Action</th></tr><tr><td>Clause sensible</td><td>Haute</td><td>Renegocier la redaction et cadrer les obligations.</td></tr></table></main></body></html>`;
    }
    if (directionId === "doctrine_two_columns") {
        return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#fff;color:#111827;font-family:"Times New Roman",Times,serif;font-size:13px;line-height:1.5}
.page{width:680px;min-height:860px;margin:0 auto;padding:46px 54px;box-sizing:border-box}
.date{text-align:right;font-style:italic;margin:0 0 22px}h1{max-width:560px;margin:0 auto 8px;text-align:center;font-size:32px;line-height:1.1;font-weight:500}
.subtitle{text-align:center;font-style:italic;color:#6b7280;font-size:19px;margin:0 0 28px}
.refs{border-top:1.3px solid #111827;border-bottom:1.3px solid #111827;padding:10px 0;margin:0 0 30px}
.columns{display:grid;grid-template-columns:1fr 1fr;gap:34px;text-align:justify}.columns h2{font-size:21px;line-height:1.15;margin:0 0 18px;font-weight:700}.columns p{margin:0 0 14px}.quote{font-style:italic}
</style></head><body><main class="page"><p class="date">Date d'analyse</p><h1>${title}</h1><p class="subtitle">Sous-titre doctrinal ou question juridique</p><div class="refs"><strong>Auteur</strong> - Organisation - References</div><section class="columns"><div><h2>I. Premiere analyse</h2><p>Exemple de colonne dense, inspiree des notes doctrinales et articles juridiques.</p><p>Les paragraphes sont plus compacts, avec une logique de lecture comparative.</p></div><div><h2>II. Portee pratique</h2><p>La deuxieme colonne accueille l'analyse, les consequences et les recommandations.</p><p class="quote">Citation ou extrait important mis en evidence.</p></div></section></main></body></html>`;
    }
    return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;background:#fff;color:#111827;font-family:"Times New Roman",Times,serif;font-size:14px;line-height:1.55}
.page{width:680px;min-height:860px;margin:0 auto;padding:48px 58px;box-sizing:border-box}.date{text-align:right;font-style:italic;margin:0 0 20px}
h1{font-size:25px;line-height:1.15;margin:0 0 26px}.author{display:flex;gap:20px;align-items:center;border-bottom:1.4px solid #111827;padding-bottom:18px;margin-bottom:22px}
.logo{width:56px;height:56px;border:1px solid #d1d5db;display:flex;align-items:center;justify-content:center}.author strong{font-size:18px}h2{font-size:18px;margin:22px 0 8px}p{margin:0 0 10px}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:12px;line-height:1.35}th,td{border:1px solid #d1d5db;padding:6px 8px;vertical-align:top}th{background:#f3f4f6;text-align:left}
</style></head><body><main class="page"><p class="date">Date d'analyse</p><h1>${title}</h1><section class="author"><div class="logo">Logo</div><div><strong>Auteur</strong><p>Organisation<br>Departement juridique</p></div></section><p>Paragraphe introductif neutre destine a tester la densite, les marges, la typographie et le rythme general du document.</p><h2>Section principale</h2><p>Exemple de contenu generique permettant de visualiser le rendu sans exposer de donnees personnelles ou professionnelles.</p><h2>Tableau des risques prioritaires</h2><table><tr><th style="width:34%">Risque</th><th style="width:16%">Gravite</th><th>Action recommandee</th></tr><tr><td>Clause imprecise</td><td>Elevee</td><td>Clarifier le champ, la duree et les consequences pratiques.</td></tr></table></main></body></html>`;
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

type AtelierMode = "image" | "direct" | "html" | "image_html";
type HtmlVariableReport = {
    variables: { escaped: string[]; raw: string[] };
    zones?: unknown[];
    has_mike_zones?: boolean;
    has_mike_variables: boolean;
    unknown_variables: string[];
    is_standard: boolean;
} | null;

export function AtelierPage() {
    const [mode, setMode] = useState<AtelierMode>("image");
    const [outputFormat, setOutputFormat] = useState<AtelierOutputFormat>("a4");
    const [imagePresetId, setImagePresetId] = useState("premium");
    const [strongRandomization, setStrongRandomization] = useState(true);
    const [generationCount, setGenerationCount] = useState(0);
    const [stylePrompt, setStylePrompt] = useState(DEFAULT_STYLE_PROMPT);
    const [styleNotes, setStyleNotes] = useState(DEFAULT_STYLE_NOTES);
    const [generatedBrief, setGeneratedBrief] = useState(
        "Aucun test lance. Choisis un mode puis genere une direction de style.",
    );
    const [moodboardImages, setMoodboardImages] = useState<AtelierMoodboardImage[]>([]);
    const [selectedMoodboardId, setSelectedMoodboardId] = useState("");
    const [expandedMoodboard, setExpandedMoodboard] = useState<AtelierMoodboardImage | null>(null);
    const [isGenerating, setIsGenerating] = useState(false);
    const [isOptimizingPrompt, setIsOptimizingPrompt] = useState(false);
    const [promptOptimizerModel, setPromptOptimizerModel] = useState("__default");
    const [promptOptimizerTarget, setPromptOptimizerTarget] = useState<"prompt" | "notes" | "both">("both");
    const [isReconstructingHtml, setIsReconstructingHtml] = useState(false);
    const [reconstructingMoodboardIds, setReconstructingMoodboardIds] = useState<string[]>([]);
    const [generationError, setGenerationError] = useState("");
    const [generatedHtmlByMoodboard, setGeneratedHtmlByMoodboard] = useState<Record<string, string>>({});
    const [docwowHtmlByMoodboard, setDocwowHtmlByMoodboard] = useState<Record<string, string>>({});
    const [directHtmlPreview, setDirectHtmlPreview] = useState("");
    const [directDocwowHtmlPreview, setDirectDocwowHtmlPreview] = useState("");
    const [importedHtmlPreview, setImportedHtmlPreview] = useState("");
    const [importedHtmlFilename, setImportedHtmlFilename] = useState("");
    const [importedImageDataUrl, setImportedImageDataUrl] = useState("");
    const [importedImageFilename, setImportedImageFilename] = useState("");
    const [importedImageHtmlPreview, setImportedImageHtmlPreview] = useState("");
    const [htmlVariableReport, setHtmlVariableReport] = useState<HtmlVariableReport>(null);
    const [isCheckingHtmlVariables, setIsCheckingHtmlVariables] = useState(false);
    const [isTemplateizingHtml, setIsTemplateizingHtml] = useState(false);
    const [projects, setProjects] = useState<MikeProject[]>([]);
    const [selectedProjectId, setSelectedProjectId] = useState("");
    const [isSavingTemplate, setIsSavingTemplate] = useState(false);
    const reconstructingMoodboardIdsRef = useRef(new Set<string>());

    const selectedMoodboard = useMemo(
        () => moodboardImages.find((image) => image.id === selectedMoodboardId) ?? null,
        [moodboardImages, selectedMoodboardId],
    );

    const previewDirectionId =
        mode === "html"
            ? "html"
            : mode === "direct"
            ? "direct"
            : selectedMoodboard?.direction_id ?? selectedMoodboard?.id ?? "neutral";

    const generatedHtmlPreview =
        mode === "html"
            ? importedHtmlPreview
            : mode === "image_html"
            ? importedImageHtmlPreview
            : mode === "direct"
            ? directHtmlPreview
            : selectedMoodboardId ? generatedHtmlByMoodboard[selectedMoodboardId] ?? "" : "";
    const docwowPreviewHtml =
        mode === "direct"
            ? directDocwowHtmlPreview
            : selectedMoodboardId ? docwowHtmlByMoodboard[selectedMoodboardId] ?? "" : "";
    const currentPreviewHtml = docwowPreviewHtml || generatedHtmlPreview;
    const previewHasMikeVariables = currentPreviewHtml ? htmlHasMikeVariables(currentPreviewHtml) : false;

    const styleTitle =
        mode === "html"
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
        setIsGenerating(true);
        setGeneratedBrief("Generation OpenAI Images en cours : creation de 3 directions visuelles de template DOCX...");
        try {
            const preset = IMAGE_PRESETS.find((item) => item.id === imagePresetId) ?? IMAGE_PRESETS[1];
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
        setStyleNotes(DEFAULT_STYLE_NOTES);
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
        setImportedHtmlFilename("");
        setImportedImageDataUrl("");
        setImportedImageFilename("");
        setImportedImageHtmlPreview("");
        setHtmlVariableReport(null);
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
        setGeneratedBrief(`${file.name} charge. Clique sur "Transformer l'image en HTML" pour reconstruire le template.`);
    }

    async function pasteImageFromClipboard() {
        setGenerationError("");
        try {
            const items = await navigator.clipboard.read();
            for (const item of items) {
                const imageType = item.types.find((type) => type.startsWith("image/"));
                if (!imageType) continue;
                const blob = await item.getType(imageType);
                const extension = imageType.split("/")[1] || "png";
                const file = new File([blob], `clipboard-image.${extension}`, { type: imageType });
                await importImageFile(file);
                setGeneratedBrief("Image collee depuis le presse-papiers. Clique sur \"Transformer l'image en HTML\".");
                return;
            }
            setGenerationError("Aucune image detectee dans le presse-papiers.");
        } catch (error) {
            setGenerationError(
                error instanceof Error
                    ? `Impossible de lire le presse-papiers : ${error.message}`
                    : "Impossible de lire le presse-papiers.",
            );
        }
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
        setGeneratedBrief("Analyse de l'image importee et reconstruction HTML en cours...");
        try {
            const result = await generateAtelierDocwowHtmlFromImage({
                selected_image_data_url: importedImageDataUrl,
                prompt: "",
                notes: "",
                direction_title: importedImageFilename || "Image importee",
                moodboard_prompt: undefined,
                output_format: outputFormat,
            });
            setImportedImageHtmlPreview(result.html);
            setGeneratedBrief("Image transformee en HTML. Tu peux maintenant ajouter/sauvegarder les variables Canvas.");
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
        setMode("html");
        setMoodboardImages([]);
        setSelectedMoodboardId("");
        setDirectHtmlPreview("");
        setDirectDocwowHtmlPreview("");
        setImportedHtmlFilename(file.name);
        setImportedHtmlPreview(html);
        setHtmlVariableReport(null);
        setGeneratedBrief(`${file.name} charge en preview brute. Clique sur "Check variables" pour inspecter, puis "Ajouter variables" pour le transformer en template Canvas.`);
    }

    async function checkImportedHtmlVariables() {
        const html = importedHtmlPreview || generatedHtmlPreview;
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
            setGeneratedBrief(`Zones ajoutees : ${zoneCount || count} slot(s) Canvas detecte(s). Tu peux sauvegarder ce template dans le projet.`);
        } catch (error) {
            setGenerationError(error instanceof Error ? error.message : String(error));
        } finally {
            setIsTemplateizingHtml(false);
        }
    }

    async function optimizePrompt(target: "prompt" | "notes" | "both" = promptOptimizerTarget) {
        setGenerationError("");
        const currentPrompt = stylePrompt.trim();
        const currentNotes = styleNotes.trim();
        if (target === "prompt" && !currentPrompt) {
            setGenerationError("Ecris d'abord un prompt moodboard a optimiser.");
            return;
        }
        if (target === "notes" && !currentNotes) {
            setGenerationError("Ecris d'abord des notes de style a optimiser.");
            return;
        }
        if (target === "both" && !currentPrompt && !currentNotes) {
            setGenerationError("Ecris un prompt ou des notes avant de lancer l'optimisation.");
            return;
        }
        setIsOptimizingPrompt(true);
        try {
            const result = await optimizeAtelierPrompt({
                prompt: currentPrompt,
                notes: currentNotes,
                target,
                model: promptOptimizerModel === "__default" ? undefined : promptOptimizerModel,
            });
            if (target === "prompt" || target === "both") {
                setStylePrompt(result.prompt);
            }
            if (target === "notes" || target === "both") {
                setStyleNotes(result.notes);
            }
            setGeneratedBrief(`Prompt optimise avec ${result.model}. Cible : ${target}.`);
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
            if (mode === "html" && !htmlHasMikeVariables(html)) {
                throw new Error("Ce HTML n'a pas encore de variables Mike. Clique d'abord sur \"Ajouter variables Canvas\".");
            }
            const templateHtml = htmlHasMikeVariables(html)
                ? html
                : (await templateizeAtelierHtml({ html, source: mode === "html" ? "html" : mode === "image" ? "image" : "prompt" })).html;
            const label = mode === "image"
                ? selectedMoodboard?.title ?? selectedMoodboard?.label ?? "Moodboard"
                : mode === "html"
                  ? importedHtmlFilename.replace(/\.html$/i, "") || "HTML"
                : "Direct";
            const filename = safeHtmlTemplateFilename(`template-html-${label}`);
            const file = new File([templateHtml], filename, { type: "text/html;charset=utf-8" });
            const doc = await uploadProjectDocument(selectedProjectId, file);
            const project = projects.find((item) => item.id === selectedProjectId);
            const suffix = htmlHasMikeVariables(html)
                ? "Zones ou variables existantes conservees."
                : "Zones Canvas neutres ajoutees automatiquement.";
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
        <main className="h-full overflow-y-auto bg-[#f7f6f2] px-4 py-6 text-gray-950 dark:bg-[#151514] dark:text-neutral-100 md:px-6">
            <div className="mx-auto flex max-w-[92rem] flex-col gap-5">
                <header className="flex items-start justify-between gap-4">
                    <div>
                        <p className="mb-2 inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-600 dark:border-white/10 dark:bg-white/[0.06] dark:text-neutral-300">
                            <FlaskConicalMini /> Fonction temporaire
                        </p>
                        <h1 className="font-serif text-4xl">Atelier</h1>
                        <p className="mt-2 max-w-2xl text-sm text-gray-500 dark:text-neutral-400">
                            Espace de test pour explorer des styles visuels, moodboards GPT image, profils de rendu DOCX et templates avant de les brancher proprement dans Canvas.
                        </p>
                    </div>
                </header>

                <section className="grid min-h-0 gap-5 xl:grid-cols-[minmax(360px,0.82fr)_minmax(560px,1.18fr)]">
                    <div className="space-y-4">
                        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-[#1f1f1e]">
                            <div className="mb-3 flex items-center gap-2">
                                <WandSparkles className="h-4 w-4 text-gray-500" />
                                <h2 className="text-sm font-semibold">Mode de generation</h2>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMode("image");
                                        setMoodboardImages([]);
                                        setSelectedMoodboardId("");
                                        setDirectHtmlPreview("");
                                        setDirectDocwowHtmlPreview("");
                                        setGeneratedBrief("Mode image selectionne. Clique sur Generer moodboard test pour produire des directions visuelles.");
                                    }}
                                    className={`rounded-lg border px-3 py-2 text-left text-sm ${
                                        mode === "image"
                                            ? "border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                                            : "border-gray-200 bg-white text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200"
                                    }`}
                                >
                                    <span className="block font-medium">Avec image</span>
                                    <span className="mt-1 block text-xs opacity-70">Moodboard visuel puis synthese DOCX.</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMode("direct");
                                        setMoodboardImages([]);
                                        setSelectedMoodboardId("");
                                        setDirectDocwowHtmlPreview("");
                                        setGeneratedBrief("Mode sans image selectionne. Clique sur Generer style direct pour produire un style_profile sans moodboard.");
                                    }}
                                    className={`rounded-lg border px-3 py-2 text-left text-sm ${
                                        mode === "direct"
                                            ? "border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                                            : "border-gray-200 bg-white text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200"
                                    }`}
                                >
                                    <span className="block font-medium">Sans image</span>
                                    <span className="mt-1 block text-xs opacity-70">Prompt directement vers style_profile.</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMode("html");
                                        setMoodboardImages([]);
                                        setSelectedMoodboardId("");
                                        setDirectHtmlPreview("");
                                        setDirectDocwowHtmlPreview("");
                                        setGeneratedBrief("Mode HTML existant selectionne. Importe un fichier .html puis enregistre-le dans le projet.");
                                    }}
                                    className={`rounded-lg border px-3 py-2 text-left text-sm ${
                                        mode === "html"
                                            ? "border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                                            : "border-gray-200 bg-white text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200"
                                    }`}
                                >
                                    <span className="block font-medium">HTML existant</span>
                                    <span className="mt-1 block text-xs opacity-70">Transforme un HTML visuel en template Canvas sauvegardable.</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMode("image_html");
                                        setMoodboardImages([]);
                                        setSelectedMoodboardId("");
                                        setDirectHtmlPreview("");
                                        setDirectDocwowHtmlPreview("");
                                        setGeneratedBrief("Mode image existante selectionne. Importe une image puis transforme-la en HTML.");
                                    }}
                                    className={`rounded-lg border px-3 py-2 text-left text-sm ${
                                        mode === "image_html"
                                            ? "border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-neutral-950"
                                            : "border-gray-200 bg-white text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200"
                                    }`}
                                >
                                    <span className="block font-medium">Image → HTML</span>
                                    <span className="mt-1 block text-xs opacity-70">Transforme une image de template en HTML sauvegardable.</span>
                                </button>
                            </div>
                            <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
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
                            </div>
                            <div className="mt-3 flex flex-wrap gap-2">
                                {mode !== "html" && mode !== "image_html" && (
                                    <button
                                        type="button"
                                        onClick={() => void runStyleExperiment()}
                                        disabled={isGenerating || !stylePrompt.trim()}
                                        className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        {isGenerating ? "Generation..." : mode === "image" ? "Generer moodboard test" : "Generer style direct"}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={resetExperiment}
                                    className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                >
                                    Reset
                                </button>
                            </div>
                            {mode !== "html" && mode !== "image_html" && (
                            <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                                <div className="mb-2 flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold text-gray-700 dark:text-neutral-200">Optimisation GPT</p>
                                    <button
                                        type="button"
                                        onClick={() => void optimizePrompt()}
                                        disabled={isOptimizingPrompt || (!stylePrompt.trim() && !styleNotes.trim())}
                                        className="rounded-md bg-gray-900 px-2.5 py-1.5 text-[11px] font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        {isOptimizingPrompt ? "Optimisation..." : "Optimiser selection"}
                                    </button>
                                </div>
                                <div className="grid gap-2 sm:grid-cols-2">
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
                                    <label className="text-[11px] font-medium text-gray-500 dark:text-neutral-400">
                                        Prompt a optimiser
                                        <select
                                            value={promptOptimizerTarget}
                                            onChange={(event) => setPromptOptimizerTarget(event.target.value as "prompt" | "notes" | "both")}
                                            className="mt-1 w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-900 outline-hidden dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                                        >
                                            <option value="both">Prompt + notes</option>
                                            <option value="prompt">Prompt moodboard</option>
                                            <option value="notes">Notes de style</option>
                                        </select>
                                    </label>
                                </div>
                            </div>
                            )}
                            {mode === "image" && (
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
                            {mode === "image" && (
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
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => void checkImportedHtmlVariables()}
                                            disabled={isCheckingHtmlVariables || !importedHtmlPreview}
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
                                        <div className="mt-3 rounded-md border border-gray-200 bg-gray-50 p-2 text-[11px] text-gray-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-300">
                                            <p className="font-medium text-gray-700 dark:text-neutral-200">
                                                {htmlVariableReport.has_mike_zones
                                                    ? `${htmlVariableReport.zones?.length ?? 0} zone(s) Canvas detectee(s)`
                                                    : htmlVariableReport.has_mike_variables
                                                    ? `${htmlVariableReport.variables.escaped.length + htmlVariableReport.variables.raw.length} variable(s) detectee(s)`
                                                    : "Aucune variable ou zone Mike detectee"}
                                            </p>
                                            {htmlVariableReport.has_mike_zones && (
                                                <p className="mt-1">
                                                    Zones: {(htmlVariableReport.zones ?? [])
                                                        .map((zone) => typeof zone === "object" && zone && "id" in zone ? String((zone as { id?: unknown }).id) : "")
                                                        .filter(Boolean)
                                                        .join(", ") || "aucune"}
                                                </p>
                                            )}
                                            {(htmlVariableReport.variables.escaped.length > 0 || htmlVariableReport.variables.raw.length > 0) && (
                                                <p className="mt-1">
                                                    Texte: {htmlVariableReport.variables.escaped.join(", ") || "aucune"}<br />
                                                    HTML: {htmlVariableReport.variables.raw.join(", ") || "aucune"}
                                                </p>
                                            )}
                                            {!htmlVariableReport.is_standard && (
                                                <p className="mt-1 text-amber-700 dark:text-amber-200">
                                                    Non standard: {htmlVariableReport.unknown_variables.join(", ")}
                                                </p>
                                            )}
                                        </div>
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
                                        <span className="block font-semibold">Coller une image ici</span>
                                        <span className="mt-1 block opacity-80">Clique dans cette zone puis fais Ctrl+V. Ce mode evite souvent les permissions du presse-papiers.</span>
                                    </div>
                                    <label className="block text-xs font-medium text-gray-600 dark:text-neutral-300">
                                        Importer une image de template
                                        <input
                                            type="file"
                                            accept="image/*"
                                            onChange={(event) => void importImageFile(event.target.files?.[0] ?? null)}
                                            className="mt-2 block w-full text-xs text-gray-600 file:mr-3 file:rounded-md file:border-0 file:bg-gray-900 file:px-3 file:py-2 file:text-xs file:font-medium file:text-white dark:text-neutral-300 dark:file:bg-neutral-100 dark:file:text-neutral-950"
                                        />
                                    </label>
                                    <p className="mt-2 text-[11px] text-gray-500 dark:text-neutral-500">
                                        {importedImageFilename ? `Charge : ${importedImageFilename}` : "L'image sera utilisee comme reference visuelle directe."}
                                    </p>
                                    <div className="mt-3 flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => void pasteImageFromClipboard()}
                                            disabled={isReconstructingHtml || typeof navigator === "undefined" || !navigator.clipboard?.read}
                                            className="rounded-md border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200"
                                        >
                                            Coller depuis le presse-papiers
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void generateHtmlFromImportedImage()}
                                            disabled={isReconstructingHtml || !importedImageDataUrl}
                                            className="rounded-md bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                        >
                                            {isReconstructingHtml ? "Transformation..." : "Transformer l'image en HTML"}
                                        </button>
                                    </div>
                                </div>
                            )}
                            <p className="mt-3 rounded-lg bg-gray-50 p-3 text-xs text-gray-600 dark:bg-white/[0.04] dark:text-neutral-300">
                                {generatedBrief}
                            </p>
                            {generationError && (
                                <p className="mt-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">
                                    {generationError}
                                </p>
                            )}
                        </div>

                        {mode !== "html" && mode !== "image_html" && (
                        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#1f1f1e]">
                            <div className="mb-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                    <ImageIcon className="h-4 w-4 text-gray-500" />
                                    <h2 className="text-sm font-semibold">Prompt moodboard</h2>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => void optimizePrompt("prompt")}
                                    disabled={isOptimizingPrompt || !stylePrompt.trim()}
                                    className="rounded-md border border-gray-200 px-2.5 py-1.5 text-[11px] font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200"
                                >
                                    {isOptimizingPrompt ? "..." : "Optimiser"}
                                </button>
                            </div>
                            <textarea
                                value={stylePrompt}
                                onChange={(event) => setStylePrompt(event.target.value)}
                                placeholder="Decris le rendu a tester : note cabinet, courrier, slide paysage, tableau de risques, fiche client..."
                                className="min-h-36 w-full resize-y rounded-lg border border-gray-200 bg-white p-3 text-sm outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                            />
                            <p className="mt-2 text-xs text-gray-400 dark:text-neutral-500">
                                {mode === "image"
                                    ? "Ce mode servira a lancer GPT image pour produire 2-4 directions visuelles."
                                    : "Ce mode ignore l'image et condense directement le prompt en style_profile."}
                            </p>
                        </div>
                        )}

                        {mode !== "html" && mode !== "image_html" && (
                        <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#1f1f1e]">
                            <div className="mb-3 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                    <Palette className="h-4 w-4 text-gray-500" />
                                    <h2 className="text-sm font-semibold">Notes de style</h2>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => void optimizePrompt("notes")}
                                    disabled={isOptimizingPrompt || !styleNotes.trim()}
                                    className="rounded-md border border-gray-200 px-2.5 py-1.5 text-[11px] font-medium text-gray-700 disabled:opacity-40 dark:border-white/10 dark:text-neutral-200"
                                >
                                    {isOptimizingPrompt ? "..." : "Optimiser"}
                                </button>
                            </div>
                            <textarea
                                value={styleNotes}
                                onChange={(event) => setStyleNotes(event.target.value)}
                                placeholder="Contraintes visuelles : densite, marges, typo, colonnes, tableaux, sobriete, couleurs..."
                                className="min-h-28 w-full resize-y rounded-lg border border-gray-200 bg-white p-3 text-sm outline-hidden focus:border-gray-400 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-100"
                            />
                        </div>
                        )}
                    </div>

                    <div className="min-h-0 rounded-xl border border-gray-200 bg-gray-100 p-4 shadow-sm dark:border-white/10 dark:bg-black/20">
                        <div className="mb-3 flex items-center justify-between">
                            <div>
                                <h2 className="text-sm font-semibold">{mode === "html" ? "Preview HTML" : "Preview note DOCX"}</h2>
                                <p className="text-xs text-gray-500 dark:text-neutral-500">
                                    {mode === "html"
                                        ? "Apercu du HTML importe avant sauvegarde comme template Canvas."
                                        : "Apercu dynamique : selectionne un moodboard pour changer la structure."}
                                </p>
                            </div>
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
                            <div className="grid gap-3 md:grid-cols-3">
                                {(moodboardImages.length
                                    ? moodboardImages.map((image, index) => ({
                                          id: image.id,
                                          label: String.fromCharCode(65 + index),
                                          title: image.title ?? image.label,
                                          detail: "Image generee par OpenAI",
                                          dataUrl: image.data_url,
                                      }))
                                    : [
                                          { id: "placeholder-a", label: "A", title: "LaTeX sobre", detail: "Serif, filet, une colonne", dataUrl: "" },
                                          { id: "placeholder-b", label: "B", title: "Cabinet premium", detail: "Verdict haut, tableaux courts", dataUrl: "" },
                                          { id: "placeholder-c", label: "C", title: "Doctrine 2 colonnes", detail: "Titre centre, densite forte", dataUrl: "" },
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
                                        className={`relative flex aspect-[4/3] flex-col justify-between overflow-hidden rounded-lg border p-3 text-xs transition ${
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
                                        <div className={card.dataUrl ? "relative rounded-md bg-white/90 p-2 shadow-sm" : ""}>
                                            <span className="font-semibold">Moodboard {card.label}</span>
                                        </div>
                                        {generationCount || card.dataUrl ? (
                                            <>
                                                <div className={card.dataUrl ? "relative rounded-md bg-white/90 p-2 shadow-sm" : ""}>
                                                    <span className="block text-sm font-medium text-gray-900">{card.title}</span>
                                                    <span className="block text-gray-500">{card.detail}</span>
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
                        <div className="mb-3 rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-white/[0.04]">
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
                                    {previewHasMikeVariables ? (
                                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-800 dark:border-emerald-300/30 dark:bg-emerald-400/10 dark:text-emerald-100">
                                            Variables Mike detectees dans le HTML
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
                        <div className="overflow-auto rounded-lg bg-gray-200/70 p-3 dark:bg-black/25">
                            {docwowPreviewHtml ? (
                                <iframe
                                    title="Preview Docwow"
                                    srcDoc={docwowPreviewHtml}
                                    className="mx-auto h-[760px] w-full max-w-[760px] rounded-md bg-white shadow-sm"
                                />
                            ) : generatedHtmlPreview ? (
                                <iframe
                                    title="Preview HTML reconstruit"
                                    srcDoc={generatedHtmlPreview}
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
        </main>
    );
}

function FlaskConicalMini() {
    return <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />;
}
