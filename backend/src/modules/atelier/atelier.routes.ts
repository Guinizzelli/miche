import { Router } from "express";
import { spawn } from "child_process";
import path from "path";
import fs from "fs";
import { requireAuth } from "../../middleware/auth";
import { createServerSupabase } from "../../lib/supabase";
import { getUserApiKeys } from "../../lib/providerCredentials";
import { getUserModelSettings } from "../user/user.service";
import { completeText, resolveModel } from "../../lib/llm";
import { normalizeDocxZipPaths } from "../../lib/convert";
import { extractTemplateVariables, extractTemplateZones } from "../../lib/htmlTemplates";
import { isAtelierHtmlWithinLimit } from "./atelier.input";

export const atelierRouter = Router();

const DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PROMPT_OPTIMIZER_DEFAULT_MODEL = "gpt-6.1-sol";

type OpenAIImageGenerationResponse = {
  data?: { b64_json?: string; revised_prompt?: string }[];
  error?: { message?: string };
};

type MoodboardDirection = {
  id: string;
  label: string;
  title: string;
  prompt: string;
  family?: string;
};

const MOODBOARD_DIRECTIONS: MoodboardDirection[] = [
  {
    id: "clean_one_column",
    label: "Moodboard A",
    title: "Une colonne nette",
    prompt:
      "single-column layout with a title area, optional subtitle area, introduction area, horizontal divider, and body area",
    family: "document",
  },
  {
    id: "visual_memo",
    label: "Moodboard B",
    title: "Blocs visuels",
    prompt:
      "modular block layout with a header area, short intro block, body blocks, and optional side note slot",
    family: "visual_memo",
  },
  {
    id: "editorial_two_columns",
    label: "Moodboard C",
    title: "Deux colonnes",
    prompt:
      "two-column layout with title area, metadata line, two body columns, and optional reference/footer strip",
    family: "two_column_article",
  },
];

const FORM_FAMILIES = [
  "document",
  "visual_memo",
  "two_column_article",
  "executive_dashboard",
  "formal_letter",
  "procedural_brief",
  "board_slide",
  "mindmap",
] as const;

function strongFormDirections(prompt: string, notes: string, count: number, format: AtelierOutputFormat): MoodboardDirection[] {
  const requested = inferRequestedFormFamily(prompt, notes, format);
  const letter: MoodboardDirection[] = [
    {
      id: "letter_classic",
      label: "Moodboard A",
      title: "Lettre classique",
      family: "formal_letter",
      prompt: "classic formal correspondence layout, sender block top left, date top right, recipient block, subject line, salutation, long body paragraphs, closing and signature, serif typography, no tables, no report sections",
    },
    {
      id: "letter_modern",
      label: "Moodboard B",
      title: "Lettre moderne",
      family: "formal_letter",
      prompt: "modern cover-letter layout, left vertical contact sidebar or header band, sans-serif typography, clear subject area, compact paragraphs, elegant signature block, no tables, no risk blocks",
    },
    {
      id: "letter_institutional",
      label: "Moodboard C",
      title: "Lettre institutionnelle",
      family: "formal_letter",
      prompt: "formal institutional letterhead layout, strong top header, recipient and reference metadata, body text with restrained hierarchy, closing/signature area, sober official style, no report components",
    },
  ];
  const slide: MoodboardDirection[] = [
    { id: "slide_board", label: "Moodboard A", title: "Slide board", family: "board_slide", prompt: "16:9 board slide, large title, three strong columns, sparse text, executive visual hierarchy, no A4 report structure" },
    { id: "slide_cards", label: "Moodboard B", title: "Slide cartes", family: "board_slide", prompt: "16:9 slide with card grid, key takeaway block, compact table strip, modern sans-serif, strong whitespace" },
    { id: "slide_split", label: "Moodboard C", title: "Slide split", family: "board_slide", prompt: "16:9 split-screen presentation layout, left title narrative, right structured blocks, high contrast but professional" },
  ];
  const dashboard: MoodboardDirection[] = [
    { id: "dashboard_cards", label: "Moodboard A", title: "Dashboard cartes", family: "executive_dashboard", prompt: "screen-first dashboard with KPI cards, verdict band, priority table, compact grid, modern sans-serif" },
    { id: "dashboard_radar", label: "Moodboard B", title: "Dashboard synthese", family: "executive_dashboard", prompt: "analytical dashboard with large summary panel, ranked list, status chips, structured table, dense but readable" },
    { id: "dashboard_report", label: "Moodboard C", title: "Dashboard rapport", family: "executive_dashboard", prompt: "hybrid dashboard-report, wide top metrics, two-column body, action list, restrained professional palette" },
  ];
  const mindmap: MoodboardDirection[] = [
    { id: "mindmap_radial", label: "Moodboard A", title: "Carte radiale", family: "mindmap", prompt: "radial mind-map layout, central node, branches around it, compact labels, clean connector lines" },
    { id: "mindmap_tree", label: "Moodboard B", title: "Arbre structure", family: "mindmap", prompt: "tree-like mind-map template, left-to-right hierarchy, branch groups, minimal nodes and connectors" },
    { id: "mindmap_clusters", label: "Moodboard C", title: "Clusters", family: "mindmap", prompt: "cluster-based mind map, grouped zones, central topic, multiple visual islands, subtle color coding" },
  ];
  const document: MoodboardDirection[] = [
    { id: "clean_one_column", label: "Moodboard A", title: "Une colonne", family: "document", prompt: "single-column document layout with title, optional subtitle, introduction, horizontal divider, and body area" },
    { id: "visual_memo", label: "Moodboard B", title: "Blocs", family: "visual_memo", prompt: "modular document layout with header, intro block, body blocks, and optional side note slot" },
    { id: "editorial_two_column", label: "Moodboard C", title: "Deux colonnes", family: "two_column_article", prompt: "two-column document layout with metadata strip, two text columns, and optional footer/reference area" },
  ];
  const pool =
    requested === "formal_letter" ? letter
      : requested === "board_slide" ? slide
      : requested === "executive_dashboard" ? dashboard
      : requested === "mindmap" ? mindmap
      : document;
  return pool.slice(0, count);
}

type AtelierOutputFormat = "a4" | "dashboard" | "mindmap" | "slide_landscape" | "letter";

function normalizeAtelierOutputFormat(value: unknown): AtelierOutputFormat {
  return value === "dashboard" || value === "mindmap" || value === "slide_landscape" || value === "letter" ? value : "a4";
}

function inferRequestedFormFamily(prompt: string, notes: string, format: AtelierOutputFormat): string {
  const text = `${prompt}\n${notes}`.toLowerCase();
  if (format === "letter" || /\b(lettre|courrier|letter|cover letter|motivation|candidature|adresse|destinataire|signature)\b/.test(text)) {
    return "formal_letter";
  }
  if (format === "slide_landscape" || /\b(slide|presentation|ppt|deck|board)\b/.test(text)) return "board_slide";
  if (format === "dashboard" || /\b(dashboard|tableau de bord|kpi|score|cards?)\b/.test(text)) return "executive_dashboard";
  if (format === "mindmap" || /\b(carte mentale|mind ?map|schema|branches?)\b/.test(text)) return "mindmap";
  return "";
}

function atelierFormatInstruction(format: AtelierOutputFormat): string {
  if (format === "dashboard") {
    return `Output format: DASHBOARD.
- Create a screen-first analytical dashboard, not an A4 page.
- Use a wide responsive container, dense but readable cards, KPI/verdict blocks, tables, and priority grids.
- Optimize for browser viewing and project preview. PDF export is secondary.
- Keep layout deterministic and static HTML/CSS only.`;
  }
  if (format === "mindmap") {
    return `Output format: MIND MAP.
- Create a visual mind-map template with a central topic and clear branches/clusters.
- Use static HTML/CSS nodes and connector lines; no external libraries and no scripts.
- Optimize for exploring concepts, risks, arguments, obligations, or document structure.
- Keep zones granular: central node, branch headings, branch bodies.`;
  }
  if (format === "slide_landscape") {
    return `Output format: LANDSCAPE SLIDE.
- Create a 16:9 landscape slide template.
- Use width: 297mm; min-height: 167mm or an equivalent 16:9 print-safe frame.
- Include @page { size: A4 landscape; margin: 12mm; } or a clear landscape print rule.
- Use large title, strong hierarchy, sparse content, columns/cards suitable for presentation.`;
  }
  if (format === "letter") {
    return `Output format: LETTER / LEGAL CORRESPONDENCE.
- Create an A4 print-first formal letter/courrier template.
- Include sender, recipient, date, object, body, closing, signature zones.
- Use a screen preview wrapper with width:210mm and padding around 22mm 18mm.
- Use @page { size: A4; margin: 22mm 18mm; } and remove wrapper padding in print.
- Style must follow the user's requested letter/courrier direction without adding a hidden domain.`;
  }
  return `Output format: A4 DOCUMENT.
- Create print-first A4 HTML for notes, memos, analyses, or short reports.
- Use @page { size: A4; margin: 18mm; }.
- Use .dw-document or .page width:210mm; min-height:297mm; padding:18mm; box-sizing:border-box for screen preview only.
- These A4 margins are strict and invariant for every generated template: 18mm top, right, bottom, left.
- Do not use a web max-width or extra outer page padding for A4 templates.
- @media print must set .dw-document/.page to width:auto; min-height:auto; margin:0; padding:0; box-shadow:none so margins come from @page on every PDF page.
- Do not put a very large body section inside a single non-breaking table row. Avoid page-break-inside: avoid on broad tables, table rows, and large content wrappers.`;
}

type AtelierStyleProfile = {
  layout: "one_column" | "two_columns";
  tone: string;
  density: "airy" | "normal" | "compact";
  title_alignment: "left" | "center";
  date_position: "top_right" | "none";
  title_scale: "large" | "medium";
  body_font: "serif" | "sans";
  has_date_right: boolean;
  has_author_block: boolean;
  has_horizontal_rule: boolean;
  table_style: "compact" | "standard" | "minimal";
  heading_style: "academic" | "cabinet" | "modern";
  margins: "wide" | "normal" | "narrow";
  visual_summary: string;
  direction_id?: string;
};

function resolveProjectPython(): string {
  const configuredPython = process.env.DOCWOW_PYTHON_PATH?.trim();
  if (configuredPython) return configuredPython;

  const root = path.basename(process.cwd()).toLowerCase() === "backend"
    ? path.resolve(process.cwd(), "..")
    : process.cwd();
  const localPython = process.platform === "win32"
    ? path.join(root, ".venv", "Scripts", "python.exe")
    : path.join(root, ".venv", "bin", "python");
  return fs.existsSync(localPython) ? localPython : (process.platform === "win32" ? "python" : "python3");
}

async function runDocwowHtmlToDocx(args: { html: string; title: string }): Promise<{
  filename: string;
  mime_type: string;
  base64: string;
  bytes?: number;
  canonical_html?: string;
}> {
  const scriptPath = path.basename(process.cwd()).toLowerCase() === "backend"
    ? path.resolve(process.cwd(), "scripts", "atelier_docwow_convert.py")
    : path.resolve(process.cwd(), "backend", "scripts", "atelier_docwow_convert.py");
  const pythonPath = resolveProjectPython();
  return await new Promise((resolve, reject) => {
    const child = spawn(pythonPath, [scriptPath], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("Docwow conversion timed out."));
    }, 30000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      const parsed = (() => {
        try {
          return JSON.parse(stdout || "{}") as Record<string, unknown>;
        } catch {
          return null;
        }
      })();
      if (code !== 0) {
        reject(new Error(typeof parsed?.error === "string" ? parsed.error : stderr || `Docwow exited with code ${code}`));
        return;
      }
      if (!parsed || typeof parsed.base64 !== "string" || typeof parsed.filename !== "string") {
        reject(new Error("Docwow returned an invalid response."));
        return;
      }
      resolve({
        filename: parsed.filename,
        mime_type: typeof parsed.mime_type === "string" ? parsed.mime_type : DOCX_MIME_TYPE,
        base64: parsed.base64,
        bytes: typeof parsed.bytes === "number" ? parsed.bytes : undefined,
        canonical_html: typeof parsed.canonical_html === "string" ? parsed.canonical_html : undefined,
      });
    });
    child.stdin.end(JSON.stringify(args));
  });
}

function neutralPlaceholderInstruction(prompt: string, notes: string, direction: MoodboardDirection, format: AtelierOutputFormat): string {
  const requestedFamily = inferRequestedFormFamily(prompt, notes, format);
  const family = requestedFamily || direction.family || "";
  if (family === "formal_letter") {
    return `Use neutral letter placeholders only: sender name, sender address, recipient, date, subject, salutation, body paragraphs, closing, signature.
Do not include extra report components unless explicitly requested.`;
  }
  if (family === "board_slide") {
    return `Use neutral slide placeholders only: title, subtitle, three short blocks, key takeaway, small visual/table area if useful.
Do not include A4 letter addresses or dense article paragraphs.`;
  }
  if (family === "executive_dashboard") {
    return `Use neutral dashboard placeholders only: title, summary cards, status blocks, compact table, priority list.
Do not include letter addresses or academic article structure.`;
  }
  if (family === "mindmap") {
    return `Use neutral mind-map placeholders only: central topic, branch title, branch note, cluster, connector.
Do not include letter addresses or report sections unless explicitly requested.`;
  }
  return `Use only generic placeholders required by the requested layout: title, subtitle, date, author, section, paragraph, table, callout, footer, or references.
Do not add a component or document genre that the user did not request.`;
}

function buildMoodboardPrompt(prompt: string, notes: string, direction: MoodboardDirection, format: AtelierOutputFormat) {
  const requestedFamily = inferRequestedFormFamily(prompt, notes, format);
  const effectiveFamily = requestedFamily || direction.family || direction.id;
  return `Create a visual moodboard mockup for a document template.
The image should show a neutral document layout preview, not real personal data.
No real names, no real companies, no confidential text.
${neutralPlaceholderInstruction(prompt, notes, direction, format)}

${atelierFormatInstruction(format)}

Layout variation target:
${direction.title}: ${direction.prompt}

Variation requirement:
- This moodboard must strongly follow this FORM family: ${effectiveFamily}.
- The moodboards in the batch must differ materially in grid, typographic system, hierarchy, density, table treatment, callouts, headers, footers, and spacing.
- Vary form only. Do not infer workflow, personas, domain, analysis type, or business/legal content.
- Do not design for a specific domain unless the user explicitly asks for that as visible placeholder text.
- Do not introduce any unrequested style family or domain-specific component. Follow the user's visual words first.
- If the requested family conflicts with the default direction title, obey the requested family first.
- Keep the same strict print format constraints across directions.

Requested style:
${prompt}

Additional style notes:
${notes}

Focus on page composition, typography, margins, heading hierarchy, table style, and the user's requested visual mood.`;
}

function normalizeOptimizationTarget(value: unknown): "prompt" | "notes" | "both" {
  return value === "prompt" || value === "notes" || value === "both" ? value : "both";
}

function resolveAtelierOpenAIModel(model: string | null | undefined): string {
  return model?.startsWith("gpt-") ? model : "gpt-6.1-sol";
}

function normalizeMoodboardDirections(raw: unknown, count: number): MoodboardDirection[] {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const items = Array.isArray(value.directions) ? value.directions : [];
  const normalized: MoodboardDirection[] = [];
  for (let i = 0; i < items.length && normalized.length < count; i += 1) {
    const item = items[i] && typeof items[i] === "object" ? items[i] as Record<string, unknown> : {};
    const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
    if (!prompt) continue;
    const label = typeof item.label === "string" && item.label.trim() ? item.label.trim() : `Moodboard ${String.fromCharCode(65 + normalized.length)}`;
    const title = typeof item.title === "string" && item.title.trim() ? item.title.trim() : `Direction ${String.fromCharCode(65 + normalized.length)}`;
    const family = typeof item.family === "string" && FORM_FAMILIES.includes(item.family as typeof FORM_FAMILIES[number])
      ? item.family
      : undefined;
    normalized.push({
      id: `planned_${normalized.length + 1}_${(family ?? title).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "style"}`,
      label,
      title,
      family,
      prompt,
    });
  }
  if (normalized.length >= count) return normalized.slice(0, count);
  const usedFamilies = new Set(normalized.map((item) => item.family).filter(Boolean));
  for (const fallback of MOODBOARD_DIRECTIONS) {
    if (normalized.length >= count) break;
    if (fallback.family && usedFamilies.has(fallback.family)) continue;
    normalized.push({
      ...fallback,
      label: `Moodboard ${String.fromCharCode(65 + normalized.length)}`,
    });
  }
  return normalized.slice(0, count);
}

async function planMoodboardDirections(args: {
  prompt: string;
  notes: string;
  count: number;
  format: AtelierOutputFormat;
  model: string;
  apiKeys: Awaited<ReturnType<typeof getUserApiKeys>>;
}): Promise<MoodboardDirection[]> {
  try {
    const output = await completeText({
      model: args.model,
      apiKeys: args.apiKeys,
      maxTokens: 1800,
      systemPrompt: `You are a layout-variation planner for a neutral HTML template atelier.
You create divergent visual directions for template moodboard image generation.
Return only valid JSON. No markdown.
Schema:
{
  "directions": [
    {
      "label": "Moodboard A",
      "title": "short visual direction name",
      "family": "document|visual_memo|two_column_article|executive_dashboard|formal_letter|procedural_brief",
      "prompt": "brief focused only on layout/composition, not content"
    }
  ]
}

Rules:
- Produce exactly ${args.count} directions.
- Directions must be materially different in FORM: grid, typography scale, density, hierarchy, tables, callouts, headers, footers, margins.
- Do not infer domain-specific substance. Use only the domain and placeholder text explicitly requested by the user.
- Do not force any style family, tone, document genre, or domain-specific component unless the user explicitly requested it.
- Use generic placeholders only: title, subtitle, author, organisation, section, table, callout, notes, references.
- Respect the selected output format and the user's visual style, but diversify composition strongly.
- If the user asks for a letter/courrier/lettre de motivation/cover letter, all directions must be letter/correspondence layouts and must not include unrelated report sections.
- If the user asks for a slide, dashboard, or mind-map, all directions must respect that output family instead of reverting to academic reports.
- Prefer different families when possible.`,
      user: `Output format: ${args.format}

User visual prompt:
${args.prompt}

User style notes:
${args.notes}

Create ${args.count} form-only moodboard directions.`,
    });
    const parsed = extractJsonObject(output);
    return normalizeMoodboardDirections(parsed, args.count);
  } catch (error) {
    console.warn("[atelier] style_planner_fallback", {
      message: error instanceof Error ? error.message : String(error),
    });
    return normalizeMoodboardDirections(null, args.count);
  }
}

atelierRouter.post("/optimize-prompt", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const startedAt = Date.now();
    const { prompt, notes, target, model } = req.body as {
      prompt?: string;
      notes?: string;
      target?: string;
      model?: string;
    };
    const selectedTarget = normalizeOptimizationTarget(target);
    if (!prompt?.trim() && !notes?.trim()) {
      return void res.status(400).json({ detail: "prompt or notes is required" });
    }

    const db = createServerSupabase();
    const settings = await getUserModelSettings(userId, db);
    const selectedModel = resolveModel(model, settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL);
    console.info("[atelier] optimize_prompt_start", {
      user_id: userId,
      model: selectedModel,
      target: selectedTarget,
      prompt_length: prompt?.length ?? 0,
      notes_length: notes?.length ?? 0,
    });

    const output = await completeText({
      model: selectedModel,
      apiKeys: settings.api_keys,
      maxTokens: 1400,
      systemPrompt: `You are a prompt editor for a neutral design atelier.
Lightly rewrite rough French/English user inputs into a short, practical visual direction for generating document moodboards and HTML templates.
Return only valid JSON. No markdown.
Schema:
{
  "prompt": "short optimized visual direction",
  "notes": ""
}

Rules:
- Preserve the user's intent.
- Do not add personal names, real companies, or confidential content.
- Keep the result close to the user's words and do not over-design.
- Do not force any domain-specific or typography-specific style unless the user asked for it.
- Do not add taste words like "premium", "elegant", "generous margins", or "minimalist" unless they already appear in the user input.
- For print documents, say "A4 margins" or "print-safe A4 margins"; never say "generous margins" unless explicitly requested.
- Mention only the essentials: document type, page format, layout, typography family, density, and one or two constraints.
- Maximum 32 words for "prompt".
- Always return "notes" as an empty string.`,
      user: `Target: ${selectedTarget}

Current prompt:
${prompt?.trim() ?? ""}

Current notes:
${notes?.trim() ?? ""}`,
    });
    const parsed = extractJsonObject(output);
    if (!parsed) throw new Error("The optimizer did not return valid JSON.");
    const optimizedPrompt = typeof parsed.prompt === "string" ? parsed.prompt.trim() : prompt?.trim() ?? "";
    const optimizedNotes = typeof parsed.notes === "string" ? parsed.notes.trim() : notes?.trim() ?? "";
    console.info("[atelier] optimize_prompt_done", {
      user_id: userId,
      model: selectedModel,
      elapsed_ms: Date.now() - startedAt,
    });
    res.json({
      prompt: optimizedPrompt,
      notes: optimizedNotes,
      model: selectedModel,
    });
  } catch (error) {
    console.error("[atelier] optimize_prompt_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
}

function normalizeStyleProfile(raw: unknown): AtelierStyleProfile {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const layout = value.layout === "two_columns" ? "two_columns" : "one_column";
  const density = value.density === "airy" || value.density === "compact" ? value.density : "normal";
  const title_alignment = value.title_alignment === "center" ? "center" : "left";
  const table_style = value.table_style === "minimal" || value.table_style === "standard" ? value.table_style : "compact";
  const heading_style = value.heading_style === "cabinet" || value.heading_style === "modern" ? value.heading_style : "academic";
  return {
    layout,
    tone: typeof value.tone === "string" ? value.tone.slice(0, 120) : "Document",
    density,
    title_alignment,
    date_position: value.date_position === "none" ? "none" : "top_right",
    title_scale: value.title_scale === "medium" ? "medium" : "large",
    body_font: value.body_font === "sans" ? "sans" : "serif",
    has_date_right: value.has_date_right !== false,
    has_author_block: value.has_author_block !== false,
    has_horizontal_rule: value.has_horizontal_rule !== false,
    table_style,
    heading_style,
    margins: value.margins === "narrow" || value.margins === "normal" ? value.margins : "wide",
    visual_summary: typeof value.visual_summary === "string" ? value.visual_summary.slice(0, 600) : "Style extrait du moodboard selectionne.",
    direction_id: typeof value.direction_id === "string" ? value.direction_id : undefined,
  };
}

function profileForDirection(directionId?: string): Partial<AtelierStyleProfile> {
  if (directionId === "visual_memo") {
    return {
      layout: "one_column",
      tone: "Blocs visuels",
      density: "normal",
      title_alignment: "left",
      date_position: "none",
      title_scale: "medium",
      body_font: "sans",
      has_date_right: false,
      has_author_block: false,
      has_horizontal_rule: true,
      table_style: "standard",
      heading_style: "modern",
      margins: "normal",
      direction_id: directionId,
    };
  }
  if (directionId === "editorial_two_columns") {
    return {
      layout: "two_columns",
      tone: "Editorial deux colonnes",
      density: "compact",
      title_alignment: "center",
      date_position: "top_right",
      title_scale: "large",
      body_font: "serif",
      has_date_right: true,
      has_author_block: true,
      has_horizontal_rule: true,
      table_style: "minimal",
      heading_style: "academic",
      margins: "normal",
      direction_id: directionId,
    };
  }
  if (directionId === "clean_one_column") {
    return {
      layout: "one_column",
      tone: "Document une colonne",
      density: "airy",
      title_alignment: "left",
      date_position: "top_right",
      title_scale: "large",
      body_font: "serif",
      has_date_right: true,
      has_author_block: true,
      has_horizontal_rule: true,
      table_style: "compact",
      heading_style: "modern",
      margins: "normal",
      direction_id: directionId,
    };
  }
  return {};
}

function mergeDirectionProfile(profile: AtelierStyleProfile, directionId?: string): AtelierStyleProfile {
  const forced = profileForDirection(directionId);
  return normalizeStyleProfile({
    ...profile,
    ...forced,
    visual_summary: profile.visual_summary,
  });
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

async function analyzeMoodboardStyle(args: {
  imageDataUrl: string;
  prompt: string;
  notes: string;
  apiKey: string;
  model: string;
}): Promise<AtelierStyleProfile> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${args.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: args.model,
      instructions: `You analyze a document-layout moodboard image and convert it into a deterministic DOCX style profile.
Return only valid JSON. No markdown.
Schema:
{
  "layout": "one_column|two_columns",
  "tone": "short label",
  "density": "airy|normal|compact",
  "title_alignment": "left|center",
  "date_position": "top_right|none",
  "title_scale": "large|medium",
  "body_font": "serif|sans",
  "has_date_right": true,
  "has_author_block": true,
  "has_horizontal_rule": true,
  "table_style": "compact|standard|minimal",
  "heading_style": "academic|cabinet|modern",
  "margins": "wide|normal|narrow",
  "visual_summary": "short explanation of the detected visual direction"
}`,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Original style prompt:\n${args.prompt}\n\nNotes:\n${args.notes}\n\nExtract the page layout style from the attached moodboard.`,
            },
            { type: "input_image", image_url: args.imageDataUrl },
          ],
        },
      ],
      max_output_tokens: 1200,
    }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`OpenAI vision style extraction failed (${response.status}): ${text || response.statusText}`);
  }
  const json = await response.json();
  const outputText = extractResponseText(json);
  const parsed = extractJsonObject(outputText);
  if (!parsed) {
    console.warn("[atelier] test_docx_vision_parse_failed", {
      output_preview: outputText.slice(0, 500),
    });
  }
  return normalizeStyleProfile(parsed);
}

function extractHtmlDocument(raw: string): string {
  const trimmed = raw.trim().replace(/^```(?:html)?\s*/i, "").replace(/```\s*$/i, "").trim();
  const start = trimmed.search(/<!doctype html>|<html[\s>]/i);
  const end = trimmed.toLowerCase().lastIndexOf("</html>");
  if (start >= 0 && end > start) return trimmed.slice(start, end + "</html>".length);
  return trimmed;
}

function projectRoot(): string {
  return path.basename(process.cwd()).toLowerCase() === "backend"
    ? path.resolve(process.cwd(), "..")
    : process.cwd();
}

function fontDataUrl(packageName: string, fileName: string): string | null {
  const filePath = path.join(projectRoot(), "backend", "assets", "fonts", fileName);
  try {
    return `data:font/woff2;base64,${fs.readFileSync(filePath).toString("base64")}`;
  } catch {
    const developmentPath = path.join(projectRoot(), "frontend", "node_modules", "@fontsource", packageName, "files", fileName);
    try {
      return `data:font/woff2;base64,${fs.readFileSync(developmentPath).toString("base64")}`;
    } catch {
      return null;
    }
  }
}

function nodeModuleFontDataUrl(...parts: string[]): string | null {
  const filePath = path.join(projectRoot(), "backend", "assets", "fonts", parts.at(-1) ?? "");
  try {
    return `data:font/woff2;base64,${fs.readFileSync(filePath).toString("base64")}`;
  } catch {
    const developmentPath = path.join(projectRoot(), "frontend", "node_modules", ...parts);
    try {
      return `data:font/woff2;base64,${fs.readFileSync(developmentPath).toString("base64")}`;
    } catch {
      return null;
    }
  }
}

function buildLocalPremiumFontCss(): string {
  const fontsourceFaces = [
    ["Mike Academic", "stix-two-text", "stix-two-text-latin-400-normal.woff2", 400, "normal"],
    ["Mike Academic", "stix-two-text", "stix-two-text-latin-400-italic.woff2", 400, "italic"],
    ["Mike Academic", "stix-two-text", "stix-two-text-latin-700-normal.woff2", 700, "normal"],
    ["Mike Editorial", "source-serif-4", "source-serif-4-latin-400-normal.woff2", 400, "normal"],
    ["Mike Editorial", "source-serif-4", "source-serif-4-latin-700-normal.woff2", 700, "normal"],
    ["Mike Premium Serif", "cormorant-garamond", "cormorant-garamond-latin-400-normal.woff2", 400, "normal"],
    ["Mike Premium Serif", "cormorant-garamond", "cormorant-garamond-latin-700-normal.woff2", 700, "normal"],
  ] as const;
  const computerModernFaces = [
    ["Mike LaTeX", "cmu-serif-500-roman.woff2", 400, "normal"],
    ["Mike LaTeX", "cmu-serif-500-italic.woff2", 400, "italic"],
    ["Mike LaTeX", "cmu-serif-700-roman.woff2", 700, "normal"],
    ["Mike LaTeX", "cmu-serif-700-italic.woff2", 700, "italic"],
  ] as const;
  return [
    ...fontsourceFaces.map(([family, packageName, fileName, weight, style]) => {
      const src = fontDataUrl(packageName, fileName);
      if (!src) return "";
      return `@font-face{font-family:"${family}";src:url("${src}") format("woff2");font-weight:${weight};font-style:${style};font-display:swap;}`;
    }),
    ...computerModernFaces.map(([family, fileName, weight, style]) => {
      const src = nodeModuleFontDataUrl("computer-modern", "fonts", fileName);
      if (!src) return "";
      return `@font-face{font-family:"${family}";src:url("${src}") format("woff2");font-weight:${weight};font-style:${style};font-display:swap;}`;
    }),
  ]
    .filter(Boolean)
    .join("\n");
}

function injectLocalPremiumFonts(html: string): string {
  const fontCss = buildLocalPremiumFontCss();
  if (!fontCss || html.includes("font-family:\"Mike LaTeX\"")) return html;
  const css = `${fontCss}
:root{--mike-font-latex:"Mike LaTeX","CMU Serif","Computer Modern Serif","Times New Roman",serif;--mike-font-academic:"Mike Academic","STIX Two Text","Times New Roman",serif;--mike-font-editorial:"Mike Editorial","Source Serif 4","Times New Roman",serif;--mike-font-premium:"Mike Premium Serif","Cormorant Garamond",Georgia,serif;}
.mike-font-latex{font-family:var(--mike-font-latex);}
.mike-font-academic{font-family:var(--mike-font-academic);}
.mike-font-editorial{font-family:var(--mike-font-editorial);}
.mike-font-premium{font-family:var(--mike-font-premium);}`;
  if (/<\/style>/i.test(html)) return html.replace(/<\/style>/i, `${css}\n</style>`);
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `<style>${css}</style>\n</head>`);
  return `<style>${css}</style>\n${html}`;
}

const MIKE_DOCUMENT_FONTS = {
  latex: {
    family: "Mike LaTeX",
    fallback: '"CMU Serif","Computer Modern Serif","Times New Roman",serif',
  },
  academic: {
    family: "Mike Academic",
    fallback: '"STIX Two Text","Times New Roman",serif',
  },
  editorial: {
    family: "Mike Editorial",
    fallback: '"Source Serif 4","Times New Roman",serif',
  },
  premium: {
    family: "Mike Premium Serif",
    fallback: '"Cormorant Garamond",Georgia,serif',
  },
} as const;

type MikeDocumentFontKey = keyof typeof MIKE_DOCUMENT_FONTS;

function applyLocalDocumentFont(html: string, fontKey: string): string {
  const font = MIKE_DOCUMENT_FONTS[fontKey as MikeDocumentFontKey] ?? MIKE_DOCUMENT_FONTS.latex;
  const withFonts = injectLocalPremiumFonts(html);
  const stack = `"${font.family}",${font.fallback}`;
  const css = `
/* Mike document font override */
html, body, .dw-document, .page {
  font-family: ${stack} !important;
}
h1, h2, h3, h4, h5, h6, table, th, td, p, li, blockquote {
  font-family: inherit !important;
}`;
  if (/<\/head>/i.test(withFonts)) return withFonts.replace(/<\/head>/i, `<style>${css}</style>\n</head>`);
  return `<style>${css}</style>\n${withFonts}`;
}

function enforceA4HtmlFrame(html: string): string {
  html = injectLocalPremiumFonts(html);
  const a4Css = `
/* Mike enforced A4 frame */
@page { size: A4; margin: 18mm; }
html, body { margin: 0 !important; padding: 0 !important; }
.dw-document, .page {
  width: 210mm !important;
  min-height: 297mm !important;
  max-width: none !important;
  margin: 0 auto !important;
  padding: 18mm !important;
  box-sizing: border-box !important;
}
@media print {
  body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  .dw-document, .page {
    width: auto !important;
    min-height: auto !important;
    margin: 0 !important;
    padding: 0 !important;
    box-shadow: none !important;
    transform: none !important;
    zoom: 1 !important;
  }
  .dw-table, .dw-tr, .dw-td, .section-table {
    break-inside: auto !important;
    page-break-inside: auto !important;
  }
}`;
  let next = html;
  if (/<\/style>/i.test(next)) {
    next = next.replace(/<\/style>/i, `${a4Css}\n</style>`);
  } else if (/<\/head>/i.test(next)) {
    next = next.replace(/<\/head>/i, `<style>${a4Css}</style>\n</head>`);
  } else {
    next = `<style>${a4Css}</style>\n${next}`;
  }
  next = next.replace(/<div([^>]*\bclass=["'][^"']*\bdw-document\b[^"']*["'][^>]*)>/i, (match, attrs: string) => {
    let updated = attrs
      .replace(/\sdata-dw-page-width=["'][^"']*["']/i, "")
      .replace(/\sdata-dw-page-height=["'][^"']*["']/i, "")
      .replace(/\sdata-dw-margin-top=["'][^"']*["']/i, "")
      .replace(/\sdata-dw-margin-right=["'][^"']*["']/i, "")
      .replace(/\sdata-dw-margin-bottom=["'][^"']*["']/i, "")
      .replace(/\sdata-dw-margin-left=["'][^"']*["']/i, "");
    updated += ` data-dw-page-width="595.3pt" data-dw-page-height="841.9pt" data-dw-margin-top="51pt" data-dw-margin-right="51pt" data-dw-margin-bottom="51pt" data-dw-margin-left="51pt"`;
    return `<div${updated}>`;
  });
  return next;
}

const MIKE_ZONE_KINDS = new Set(["title", "text", "html", "table", "list", "aside", "footer"]);

function stripLegacyCanvasVariables(html: string): string {
  return html
    .replace(/\sdata-mike-bind-html=["'][A-Za-z0-9_-]{1,64}["']/gi, "")
    .replace(/\sdata-mike-bind=["'][A-Za-z0-9_-]{1,64}["']/gi, "")
    .replace(/{{{\s*[A-Za-z0-9_-]{1,64}\s*}}}/g, "")
    .replace(/{{(?!{)\s*[A-Za-z0-9_-]{1,64}\s*}}/g, "");
}

function neutralKindFromLegacyName(name: string, rawHtml: boolean): "title" | "text" | "html" | "table" | "list" | "aside" | "footer" {
  const normalized = name.toLowerCase();
  if (normalized.includes("table")) return "table";
  if (normalized.includes("question") || normalized.includes("recommendation")) return "list";
  if (normalized.includes("title") || normalized.includes("titre")) return "title";
  if (normalized.includes("date") || normalized.includes("author") || normalized.includes("auteur") || normalized.includes("reference")) return "text";
  return rawHtml ? "html" : "text";
}

function convertLegacyBindingsToNeutralZones(html: string): string {
  let zoneIndex = 1;
  const nextZoneAttrs = (name: string, rawHtml: boolean) => {
    const kind = neutralKindFromLegacyName(name, rawHtml);
    const label = name.replace(/[_-]+/g, " ").replace(/"/g, "");
    return ` data-mike-zone-id="zone_${zoneIndex++}" data-mike-zone-kind="${kind}" data-mike-zone-label="${label}"`;
  };
  return html
    .replace(/\sdata-mike-bind-html=["']([A-Za-z0-9_-]{1,64})["']/gi, (_match, name: string) => nextZoneAttrs(name, true))
    .replace(/\sdata-mike-bind=["']([A-Za-z0-9_-]{1,64})["']/gi, (_match, name: string) => nextZoneAttrs(name, false));
}

function removeNeutralZoneAttrs(html: string): string {
  return html
    .replace(/\sdata-mike-zone-id=["'][A-Za-z0-9_-]{1,64}["']/gi, "")
    .replace(/\sdata-mike-zone-kind=["'][A-Za-z0-9_-]{1,32}["']/gi, "")
    .replace(/\sdata-mike-zone-label=["'][^"']{0,160}["']/gi, "")
    .replace(/\sdata-mike-zone-required=["']false["']/gi, "");
}

function addNeutralZonesByHtmlHeuristics(html: string): string {
  let zoneIndex = 1;
  let output = html;
  const currentZones = extractTemplateZones(output);
  if (
    currentZones.length === 1 &&
    /<body\b[^>]*\sdata-mike-zone-id=["']zone_1["'][^>]*>/i.test(output)
  ) {
    output = removeNeutralZoneAttrs(output);
  }

  const zoneTag = (source: string, pattern: RegExp, kind: "title" | "text" | "html" | "table" | "list" | "aside" | "footer", label: string) =>
    source.replace(pattern, (tag: string) => {
      if (/data-mike-zone-id=/i.test(tag)) return tag;
      const safeLabel = label.replace(/"/g, "");
      return tag.replace(/>$/, ` data-mike-zone-id="zone_${zoneIndex++}" data-mike-zone-kind="${kind}" data-mike-zone-label="${safeLabel}">`);
    });

  output = zoneTag(output, /<p\b(?=[^>]*\bclass=["'][^"']*(?:date-line|meta-date|date)[^"']*["'])[^>]*>/gi, "text", "Date line");
  output = zoneTag(output, /<p\b(?=[^>]*\bclass=["'][^"']*(?:main-title|title)[^"']*["'])[^>]*>/gi, "title", "Main title");
  output = zoneTag(output, /<p\b(?=[^>]*\bclass=["'][^"']*(?:subtitle|sub-title|deck)[^"']*["'])[^>]*>/gi, "title", "Subtitle");
  output = zoneTag(output, /<table\b(?=[^>]*\bclass=["'][^"']*(?:author-table|meta-table|header-table|reference-table)[^"']*["'])[^>]*>/gi, "footer", "Metadata block");
  output = zoneTag(output, /<p\b(?=[^>]*\bclass=["'][^"']*(?:references|reference|footer)[^"']*["'])[^>]*>/gi, "footer", "Reference line");
  output = zoneTag(output, /<p\b(?=[^>]*\bclass=["'][^"']*(?:intro|lead|summary)[^"']*["'])[^>]*>/gi, "html", "Intro paragraph");
  output = zoneTag(output, /<td\b(?=[^>]*\bclass=["'][^"']*(?:col-left|left-column|column-left)[^"']*["'])[^>]*>/gi, "html", "Left column body");
  output = zoneTag(output, /<td\b(?=[^>]*\bclass=["'][^"']*(?:col-right|right-column|column-right)[^"']*["'])[^>]*>/gi, "html", "Right column body");
  output = zoneTag(output, /<table\b(?=[^>]*\bclass=["'][^"']*(?:risk|data-table|compact-table)[^"']*["'])[^>]*>/gi, "table", "Data table");
  output = zoneTag(output, /<blockquote\b[^>]*>/gi, "aside", "Callout");

  if (extractTemplateZones(output).length === 0) {
    output = output.replace(/<(p|h1|h2|h3|table|blockquote)\b([^>]*)>/gi, (tag: string, tagName: string, attrs: string) => {
      if (zoneIndex > 12 || /data-mike-zone-id=/i.test(tag)) return tag;
      const lower = tagName.toLowerCase();
      const kind = lower === "table" ? "table" : lower === "blockquote" ? "aside" : lower.startsWith("h") ? "title" : "html";
      const label = lower === "table" ? "Table" : lower === "blockquote" ? "Callout" : lower.startsWith("h") ? "Heading" : "Paragraph";
      return `<${tagName}${attrs} data-mike-zone-id="zone_${zoneIndex++}" data-mike-zone-kind="${kind}" data-mike-zone-label="${label}">`;
    });
  }

  return output;
}

function ensureNeutralZoneFallback(html: string): string {
  let cleaned = stripLegacyCanvasVariables(convertLegacyBindingsToNeutralZones(html));
  cleaned = addNeutralZonesByHtmlHeuristics(cleaned);
  if (extractTemplateZones(cleaned).length > 0) return cleaned;
  const zoneAttrs = ` data-mike-zone-id="zone_1" data-mike-zone-kind="html" data-mike-zone-label="Document body"`;
  if (/<main\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<main\b([^>]*)>/i, (match, attrs: string) => /data-mike-zone-id=/i.test(match) ? match : `<main${attrs}${zoneAttrs}>`);
  }
  if (/<body\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<body\b([^>]*)>/i, (match, attrs: string) => /data-mike-zone-id=/i.test(match) ? match : `<body${attrs}${zoneAttrs}>`);
  }
  return `<div${zoneAttrs}>${cleaned}</div>`;
}

function stripJsonFence(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
}

async function planHtmlTemplateSlots(args: {
  html: string;
  model: string;
  apiKeys: Awaited<ReturnType<typeof getUserModelSettings>>["api_keys"];
  source: "image" | "prompt" | "html";
}): Promise<Record<string, unknown>> {
  const output = await completeText({
    model: args.model,
    apiKeys: args.apiKeys,
    maxTokens: 2500,
    systemPrompt: `You are Mike's HTML template planning pass.
Return only strict JSON. No markdown.

Goal:
- Analyze the provided visual HTML and decide which neutral visual zones Mike should make fillable.
- Do not rewrite HTML in this pass.
- Do not invent business-specific variables.

Allowed zone kinds:
title, text, html, table, list, aside, footer

Return this JSON shape:
{
  "zones": [
    { "id": "zone_1", "kind": "title", "label": "Visible heading", "target": "short CSS-like description", "required": true, "reason": "..." }
  ],
  "remove_or_absorb_preview": [
    "descriptions of placeholder zones that must be inside a bound container or removed"
  ],
  "warnings": []
}

Rules:
- Always create zones with neutral ids: zone_1, zone_2, zone_3...
- Use kind=title for visible title/subtitle/date-like text elements.
- Use kind=html for body sections that can receive paragraphs/headings.
- Use kind=table for table-shaped zones.
- Use kind=list for list-shaped zones.
- Use kind=aside for callouts/verdict boxes.
- Use kind=footer for footer/reference notes.
- Labels should describe the visible zone, not legal substance, e.g. "Main title", "Two-column body", "Compact table".
- Prefer granular zones over large wrapper zones.
- If a visual area contains multiple visible subsections, columns, numbered headings, or bold section labels, split it into separate zones instead of one parent zone.
- For a repeated section pattern like "I. Title + paragraphs" / "II. Title + paragraphs", create one title zone for each heading and one html/text zone for each corresponding body.
- Do not zone a parent container if it would swallow several independent headings and bodies that the user may want to map separately.
- For two-column layouts, treat each column's heading and body as separate zones unless the column is purely decorative.
- If a zone is only preview placeholder text, include it in remove_or_absorb_preview.
- Never output data-mike-bind variables.`,
    user: `Source: ${args.source}

HTML:
${args.html}`,
  });
  const parsed = extractJsonObject(stripJsonFence(output));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("HTML template planner did not return a valid JSON object.");
  }
  return parsed as Record<string, unknown>;
}

async function planHtmlTemplateSlotsFromImage(args: {
  html: string;
  imageDataUrl: string;
  apiKey: string;
  model: string;
}): Promise<Record<string, unknown>> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${args.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: resolveAtelierOpenAIModel(args.model),
      instructions: `You are Mike's visual HTML template planning pass.
Return only strict JSON. No markdown.

Goal:
- Inspect the source image and the reconstructed HTML.
- Decide which neutral visual zones Mike should make fillable.
- The image is the visual source of truth. Use the HTML only to identify target elements.
- Do not invent business-specific variables.
- Do not rewrite HTML in this pass.

Allowed zone kinds:
title, text, html, table, list, aside, footer

Return this JSON shape:
{
  "zones": [
    { "id": "zone_1", "kind": "title", "label": "Visible heading", "target": "short CSS-like description", "required": true, "reason": "..." }
  ],
  "remove_or_absorb_preview": [],
  "warnings": []
}

Rules:
- Always create zones with neutral ids: zone_1, zone_2, zone_3...
- Labels must describe the visual slot, not legal substance.
- Prefer granular zones over large wrapper zones.
- Split title/body pairs, numbered sections, columns, footer/reference strips, visible tables, callouts, and list blocks.
- Do not zone a parent container if it would swallow several independently meaningful headings and bodies.
- If the image has two columns, each column should normally have separate heading/body zones.
- If the image has a table, zone the table with kind=table. If it has no table, do not invent one.
- Never output legacy variables such as title, analysis_html, risk_table_html, lawyer_reading, avocat, etc.
- The plan must be implementable on the HTML target elements.`,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Reconstructed HTML to zone:\n${args.html}`,
            },
            { type: "input_image", image_url: args.imageDataUrl, detail: "high" },
          ],
        },
      ],
      max_output_tokens: 3000,
    }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`HTML template image planner failed (${response.status}): ${text || response.statusText}`);
  }
  const json = await response.json();
  const parsed = extractJsonObject(stripJsonFence(extractResponseText(json)));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("HTML template image planner did not return a valid JSON object.");
  }
  return parsed as Record<string, unknown>;
}

async function addHiddenCanvasVariablesTechnicalPass(args: {
  html: string;
  model: string;
  apiKeys: Awaited<ReturnType<typeof getUserModelSettings>>["api_keys"];
  source: "image" | "prompt" | "html";
  imageDataUrl?: string;
  openaiApiKey?: string;
}): Promise<string> {
  const fallback = ensureNeutralZoneFallback(args.html);
  try {
    const plan = args.source === "image" && args.imageDataUrl && args.openaiApiKey
      ? await planHtmlTemplateSlotsFromImage({
        html: args.html,
        imageDataUrl: args.imageDataUrl,
        apiKey: args.openaiApiKey,
        model: args.model,
      })
      : await planHtmlTemplateSlots(args);
    const output = await completeText({
      model: args.model,
      apiKeys: args.apiKeys,
      maxTokens: 9000,
      systemPrompt: `You are Mike's neutral HTML zone rewrite pass.
Return only a complete HTML document. No markdown.

Goal:
- Preserve the existing visual HTML as much as possible.
- Convert the visual template into a Mike/Canvas neutral zone template using the provided slot plan.
- The mapping must be invisible in the raw browser preview: use data-mike-zone-* attributes, not visible {{placeholders}}.

Rules:
- Do not rewrite the layout, visual CSS, or composition except where required to make a zone fillable.
- Add data-mike-zone-id="zone_N" to existing elements that should be filled by Canvas.
- Add data-mike-zone-kind="title|text|html|table|list|aside|footer" to every zone.
- Add data-mike-zone-label="short visible label" to every zone.
- Add data-mike-zone-required="false" only for optional decorative/secondary zones.
- Keep the existing placeholder text inside zoned elements so the unrendered template remains visually understandable.
- However, if placeholder content is outside a bound element or would survive rendering, move it inside the bound container or remove it.
- Prefer semantic bindings on the existing layout over adding a generic block at the bottom.
- Bind as many relevant zones as the template naturally contains.
- Any visual direction mentioned by the user is ONLY a style direction. It must never create domain-specific variable names.
- Granularity rule: never put data-mike-zone-id on a large wrapper that contains several independently meaningful headings, columns, numbered sections, or title/body pairs.
- If a section has a heading and a body, put one title zone on the heading element and one html/text zone on the body container.
- If paragraphs are not already wrapped under a heading, add a minimal neutral wrapper such as <div data-mike-zone-id="zone_N" data-mike-zone-kind="html" data-mike-zone-label="Section body">...</div> around the body paragraphs.
- In two-column layouts, each column should normally become at least two zones: column heading and column body.
- Example target shape:
  <h2 data-mike-zone-id="zone_5" data-mike-zone-kind="title" data-mike-zone-label="Left column heading">I. Premiere analyse</h2>
  <div data-mike-zone-id="zone_6" data-mike-zone-kind="html" data-mike-zone-label="Left column body">...</div>
  <h2 data-mike-zone-id="zone_7" data-mike-zone-kind="title" data-mike-zone-label="Right column heading">II. Portee pratique</h2>
  <div data-mike-zone-id="zone_8" data-mike-zone-kind="html" data-mike-zone-label="Right column body">...</div>
- Never add data-mike-bind, data-mike-bind-html, {{variables}}, or {{{variables}}} in new Atelier templates.
- Never create business-specific zones such as lawyer_reading, avocat, risk_table_html, analysis_html, etc.
- If the page visually has several columns/sections, make each relevant container a neutral zone.
- If the template has a visible table, zone the table or its wrapper with kind="table".
- If the template has visible list blocks, zone them with kind="list".
- Never use a visible <section> containing unresolved variables.
- Keep the final HTML valid and complete.
- Respect the slot plan unless it is obviously impossible.
- The final HTML should contain at least one title zone and one content zone when possible.`,
      user: `Source: ${args.source}

Slot plan JSON:
${JSON.stringify(plan, null, 2)}

HTML to templateize:
${args.html}`,
    });
    const candidate = extractHtmlDocument(output);
    const variables = extractTemplateVariables(candidate);
    const zones = extractTemplateZones(candidate);
    const hasSemanticBinding =
      candidate.includes("data-mike-zone-id=");
    const hasOnlyBodyZone = zones.length === 1 && /<body\b[^>]*\sdata-mike-zone-id=["'][^"']+["'][^>]*>/i.test(candidate);
    if (!hasSemanticBinding || zones.length === 0 || hasOnlyBodyZone || variables.escaped.length > 0 || variables.raw.length > 0) {
      const neutralizedCandidate = ensureNeutralZoneFallback(candidate);
      const neutralizedVariables = extractTemplateVariables(neutralizedCandidate);
      const neutralizedZones = extractTemplateZones(neutralizedCandidate);
      console.warn("[atelier] technical_template_pass_invalid", {
        source: args.source,
        variables,
        zones,
        neutralized_variables: neutralizedVariables,
        neutralized_zones: neutralizedZones.length,
        html_length: candidate.length,
      });
      if (neutralizedZones.length > 0 && neutralizedVariables.escaped.length === 0 && neutralizedVariables.raw.length === 0) {
        return neutralizedCandidate;
      }
      return fallback;
    }
    return candidate;
  } catch (error) {
    console.warn("[atelier] technical_template_pass_failed", {
      source: args.source,
      message: error instanceof Error ? error.message : String(error),
    });
    return fallback;
  }
}

async function generateDocwowCompatibleHtmlFromImage(args: {
  imageDataUrl: string;
  prompt: string;
  notes: string;
  directionTitle: string;
  moodboardPrompt?: string;
  apiKey: string;
  model: string;
  outputFormat: AtelierOutputFormat;
}): Promise<string> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${args.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: args.model,
      instructions: `You convert a document-layout image into a clean HTML template.
Return only a complete HTML document. No markdown.

${atelierFormatInstruction(args.outputFormat)}

Critical constraints:
- Use the attached image as the primary source of visual truth.
- Do not apply any default house style. Typography, colors, density, tables, dividers, columns, and hierarchy must come from the image or explicit user instruction.
- Local Mike fonts exist, but use them only when the user explicitly asks for one, or when the image clearly requires a similar serif/sans mood. Otherwise use standard system fonts.
- Do not introduce any domain-specific defaults, tables, verdict blocks, review sections, or report conventions unless they are visible in the image or explicitly requested by the user.
- Treat the moodboard direction label as a weak hint only. If the label conflicts with the attached image, follow the image.
- Do not output the generic skeleton if the attached image shows a materially different composition.
- Silently inspect the image first: count columns, locate title/date/metadata, identify rules, tables, callouts, density, margins, and hierarchy; then implement that observed structure in HTML.
- Reconstruct only the page composition, hierarchy, typography mood, columns, rules, metadata blocks, callouts, and tables that are actually visible in the image.
- Do not invent a table. If the image has no visible table-like element, do not create a content table.
- Do not add named sections, tables, or domain concepts unless they are visibly present in the image or requested by the user.
- The output must be print-first A4 HTML and optimized for browser HTML-to-PDF export first, then Word/docwow compatibility second.
- The template itself owns the document margins. Do not rely on the PDF converter to add margins.
- The page must not look like a small web preview centered on a PDF page.
- Generate Docwow-native-ish HTML:
  - root content wrapper: <div class="dw-document" data-dw-page-width="595.3pt" data-dw-page-height="841.9pt" data-dw-margin-top="51pt" data-dw-margin-bottom="51pt" data-dw-margin-left="51pt" data-dw-margin-right="51pt">
  - paragraphs should use class "dw-p" and inline paragraph styles.
  - text runs should use <span class="dw-r">...</span>.
  - tables should use class "dw-table", rows "dw-tr", cells "dw-td".
  - include a <script type="application/docwow-style-meta"> JSON block defining Normal, Title, Subtitle, Heading1, Heading2 styles.
- Prefer Word-compatible structures only:
  - use tables only when the image visibly uses a table, or when a table is needed as an invisible layout fallback for columns/author blocks.
  - if a table is used only for layout, hide borders and do not make it look like a data table.
  - use paragraph margins, font-size in pt, line-height, borders, and simple background colors.
  - use explicit widths in pt or percentages on tables/cells.
- Avoid CSS grid, flex, absolute positioning, transforms, shadows, external fonts, remote images, SVG, scripts other than docwow-style-meta, CSS variables, and advanced selectors.
- Avoid border-radius if the shape matters in DOCX.
- Do not set page-break-inside: avoid on broad tables, table rows, or large content wrappers. It creates blank PDF pages when long sections move as one block.
- Use placeholder content only. Do not include personal names, companies, or confidential content.
- Use exact A4 sizing:
  - @page { size: A4; margin: 18mm; }
  - .dw-document or .page width: 210mm; min-height: 297mm; padding: 18mm; box-sizing: border-box; margin: 0 auto for screen preview.
  - @media print must set .dw-document/.page to width:auto; min-height:auto; margin:0; padding:0; box-shadow:none.
  - A4 margins are strict and invariant: 18mm on all sides and must come from @page in print.
  - do not add max-width, transform:scale, zoom, viewport-width sizing, or extra outer wrappers that shrink the A4 page.
  - @media print { body { margin:0; background:white; } .dw-document, .page { width:auto; min-height:auto; margin:0; padding:0; box-shadow:none; } }
- Never use fixed web widths like 680px, 760px, max-width: 595px, or percentage wrappers that shrink on print.
- Body may center the page for screen preview, but print CSS must make the page occupy A4 cleanly.
- Keep the user's requested visual style. If the user asks for a playful, game-like, brand-like, Roblox-like, letter, slide, or unusual style, follow that instead of a sober document style.

Minimal technical skeleton, adapt it to the image instead of copying it blindly:
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<style>
.dw-document { width:210mm; min-height:297mm; margin:0 auto; background:#fff; color:#111; font-family:Arial, sans-serif; font-size:11pt; line-height:1.25; padding:18mm; box-sizing:border-box; }
@page { size:A4; margin:18mm; }
@media print { body{margin:0;background:#fff}.dw-document{width:auto;min-height:auto;margin:0;padding:0;box-shadow:none} }
.dw-p { margin:0 0 8pt 0; padding:0; }
.dw-r { white-space:pre-wrap; }
.dw-table { border-collapse:collapse; width:100%; margin:8pt 0; table-layout:fixed; }
.dw-td { vertical-align:top; padding:4pt; }
</style>
<script type="application/docwow-style-meta">{"Normal":{"name":"Normal","styleType":"paragraph","runFmt":{"fontName":"Arial","fontSize":11}},"Title":{"name":"Title","styleType":"paragraph","paraFmt":{"alignment":"center","spaceAfter":10},"runFmt":{"fontName":"Arial","fontSize":22,"bold":true}},"Heading1":{"name":"heading 1","styleType":"paragraph","paraFmt":{"spaceBefore":12,"spaceAfter":6},"runFmt":{"fontName":"Arial","fontSize":15,"bold":true}}}</script>
</head>
<body>
<div class="dw-document" data-dw-page-width="595.3pt" data-dw-page-height="841.9pt" data-dw-margin-top="51pt" data-dw-margin-bottom="51pt" data-dw-margin-left="51pt" data-dw-margin-right="51pt">
...
</div>
</body>
</html>`,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `User requested style:\n${args.prompt}\n\nNotes:\n${args.notes}\n\nMoodboard direction label, weak hint only:\n${args.directionTitle}\n\nExact image-generation prompt for this moodboard, if available:\n${args.moodboardPrompt ?? "not available"}\n\nGenerate the faithful HTML template from the attached image now. The final HTML should visibly differ when the attached moodboard differs.`,
            },
            { type: "input_image", image_url: args.imageDataUrl, detail: "high" },
          ],
        },
      ],
      max_output_tokens: 5000,
    }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`OpenAI HTML reconstruction failed (${response.status}): ${text || response.statusText}`);
  }
  const json = await response.json();
  const html = extractHtmlDocument(extractResponseText(json));
  if (!/<html[\s>]/i.test(html)) throw new Error("OpenAI did not return a complete HTML document.");
  return html;
}

async function generateDocwowCompatibleHtmlFromPrompt(args: {
  prompt: string;
  notes: string;
  apiKey: string;
  model: string;
  outputFormat: AtelierOutputFormat;
}): Promise<string> {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${args.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: args.model,
      instructions: `You generate a clean, DOCX-convertible HTML template for the document style requested by the user.
Return only a complete HTML document. No markdown.

${atelierFormatInstruction(args.outputFormat)}

The HTML must be optimized for docwow and Word conversion:
- Generate print-first A4 HTML using .dw-document, .dw-p, .dw-r, .dw-table, .dw-tr, .dw-td.
- Do not apply any default house style. The visual style must come from the user's prompt only.
- Local Mike fonts exist, but use them only when the user explicitly asks for one. Otherwise use standard system fonts.
- Do not force domain-specific defaults, tables, verdict blocks, or report conventions unless the user asks for them.
- Include data-dw-page-width, data-dw-page-height, data-dw-margin-* attributes on .dw-document.
- Include @page { size: A4; margin: 18mm; } and @media print rules so every PDF page keeps real margins.
- .dw-document must use width:210mm; min-height:297mm; padding:18mm; box-sizing:border-box for screen preview.
- A4 margins are strict and invariant: 18mm on all sides. Do not vary margins by style.
- The HTML must not rely on the PDF converter for margins: the PDF margins must come from @page.
- In @media print, set .dw-document/.page to width:auto; min-height:auto; margin:0; padding:0; box-shadow:none.
- Never use fixed web widths like 680px, 760px, max-width:595px, or a centered narrow wrapper for the printable page.
- Include a <script type="application/docwow-style-meta"> JSON block defining Normal, Title, Subtitle, Heading1, Heading2 styles.
- Use tables only when needed for visible layout or when the user requested a table.
- Do not set page-break-inside: avoid on large table rows or large content wrappers.
- Use font sizes and spacing in pt.
- Avoid CSS grid, flex, absolute positioning, transforms, shadows, external fonts, remote images, SVG, scripts other than docwow-style-meta, CSS variables, and advanced selectors.
- Use placeholder content only. Do not include personal names, companies, or confidential content.
- Preserve the user's requested visual style as much as possible while staying Word-compatible.
- If the user requests a playful, game-like, brand-like, Roblox-like, letter, slide, or unusual style, follow that request instead of reverting to a generic document style.`,
      input: [
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: `Requested template style:\n${args.prompt}\n\nAdditional notes:\n${args.notes}\n\nGenerate the HTML template now.`,
            },
          ],
        },
      ],
      max_output_tokens: 5000,
    }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`OpenAI direct HTML generation failed (${response.status}): ${text || response.statusText}`);
  }
  const json = await response.json();
  const html = extractHtmlDocument(extractResponseText(json));
  if (!/<html[\s>]/i.test(html)) throw new Error("OpenAI did not return a complete HTML document.");
  return html;
}

atelierRouter.post("/style-moodboard", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const { prompt, notes, count, output_format, strong_randomization } = req.body as {
      prompt?: string;
      notes?: string;
      count?: number;
      image_model?: string;
      image_quality?: string;
      output_format?: string;
      strong_randomization?: boolean;
    };
    if (!prompt?.trim()) return void res.status(400).json({ detail: "prompt is required" });
    const startedAt = Date.now();
    console.info("[atelier] style_moodboard_start", {
      user_id: userId,
      prompt_length: prompt.length,
      requested_count: count ?? 3,
      image_quality: req.body?.image_quality ?? "medium",
    });

    const db = createServerSupabase();
    const [apiKeys, settings] = await Promise.all([
      getUserApiKeys(userId, db),
      getUserModelSettings(userId, db),
    ]);
    const openaiApiKey = apiKeys.openai?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
    if (!openaiApiKey) {
      return void res.status(400).json({ detail: "Configure an OpenAI API key first." });
    }

    const imageCount = Math.min(Math.max(Number.isFinite(count) ? Number(count) : 3, 1), 3);
    const outputFormat = normalizeAtelierOutputFormat(output_format);
    const imageModel = req.body?.image_model === "gpt-image-1" ? "gpt-image-1" : "gpt-image-1";
    const requestedImageQuality = req.body?.image_quality;
    const imageQuality = requestedImageQuality === "high" || requestedImageQuality === "medium" || requestedImageQuality === "low"
      ? requestedImageQuality
      : "low";
    const plannerModel = resolveModel(settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL, settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL);
    const directions = strong_randomization
      ? strongFormDirections(prompt.trim(), notes?.trim() ?? "", imageCount, outputFormat)
      : await planMoodboardDirections({
          prompt: prompt.trim(),
          notes: notes?.trim() ?? "",
          count: imageCount,
          format: outputFormat,
          model: plannerModel,
          apiKeys,
        });
    const generated = await Promise.all(directions.map(async (direction) => {
      const response = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: imageModel,
          prompt: buildMoodboardPrompt(prompt.trim(), notes?.trim() ?? "", direction, outputFormat),
          n: 1,
          size: "1024x1024",
          quality: imageQuality,
        }),
      });
      const json = (await response.json()) as OpenAIImageGenerationResponse;
      if (!response.ok) {
        throw new Error(json.error?.message ?? `OpenAI image generation failed for ${direction.label}.`);
      }
      const item = json.data?.[0];
      return item?.b64_json
        ? {
            id: direction.id,
            label: direction.label,
            title: direction.title,
            direction_id: direction.id,
            data_url: `data:image/png;base64,${item.b64_json}`,
            revised_prompt: item.revised_prompt ?? buildMoodboardPrompt(prompt.trim(), notes?.trim() ?? "", direction, outputFormat),
          }
        : null;
    }));

    const images = generated.filter(Boolean);

    console.info("[atelier] style_moodboard_done", {
      user_id: userId,
      image_count: images.length,
      planner_model: plannerModel,
      strong_randomization: !!strong_randomization,
      directions: directions.map((direction) => ({ id: direction.id, title: direction.title, family: direction.family })),
      elapsed_ms: Date.now() - startedAt,
    });
    res.json({ images });
  } catch (error) {
    console.error("[atelier] style_moodboard_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

async function renderAtelierStyleDocx(styleTitle: string, profile: AtelierStyleProfile): Promise<Buffer> {
  const {
    AlignmentType,
    BorderStyle,
    Document,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = await import("docx");

  const serif = "Times New Roman";
  const sans = "Aptos";
  const font = profile.body_font === "sans" ? sans : serif;
  const bodySize = profile.density === "compact" ? 20 : profile.density === "airy" ? 24 : 22;
  const paraAfter = profile.density === "compact" ? 80 : profile.density === "airy" ? 180 : 120;
  const margin =
    profile.margins === "narrow"
      ? { top: 720, right: 720, bottom: 720, left: 720 }
      : profile.margins === "normal"
        ? { top: 1080, right: 1080, bottom: 1080, left: 1080 }
        : { top: 1260, right: 1260, bottom: 1260, left: 1260 };
  type DocChild = InstanceType<typeof Paragraph> | InstanceType<typeof Table>;
  const children: DocChild[] = [];
  const alignTitle = profile.title_alignment === "center" ? AlignmentType.CENTER : AlignmentType.LEFT;
  const titleSize = profile.title_scale === "medium" ? 30 : 38;
  const headingSize =
    profile.heading_style === "modern" ? bodySize + 2 : profile.heading_style === "cabinet" ? bodySize + 4 : bodySize + 6;
  const headingCaps = profile.heading_style === "cabinet";
  const borderColor = profile.table_style === "minimal" ? "FFFFFF" : "CFCFCF";
  const headerFill = profile.table_style === "minimal" ? "FFFFFF" : profile.heading_style === "modern" ? "E8EEF8" : "F2F2F2";
  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 1, color: borderColor },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: borderColor },
    left: { style: BorderStyle.SINGLE, size: 1, color: borderColor },
    right: { style: BorderStyle.SINGLE, size: 1, color: borderColor },
  };
  const muted = "666666";

  if (profile.date_position === "top_right" && profile.has_date_right) {
    children.push(new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { after: 180 },
      children: [new TextRun({ text: "Date d'analyse", font, size: bodySize, italics: true })],
    }));
  }

  children.push(new Paragraph({
    alignment: alignTitle,
    spacing: { after: profile.has_author_block ? 260 : 320 },
    children: [new TextRun({ text: styleTitle || "Titre du document", font, size: titleSize, bold: true })],
  }));

  if (profile.has_author_block) {
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 14, type: WidthType.PERCENTAGE },
              borders: cellBorder,
              children: [new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: "LOGO", font: sans, size: 18, bold: true, color: muted })],
              })],
            }),
            new TableCell({
              width: { size: 86, type: WidthType.PERCENTAGE },
              borders: cellBorder,
              children: [
                new Paragraph({ children: [new TextRun({ text: "Auteur", font, size: bodySize + 4, bold: true })] }),
                new Paragraph({ children: [new TextRun({ text: "Organisation", font, size: bodySize })] }),
                new Paragraph({ children: [new TextRun({ text: "Equipe ou projet", font, size: bodySize })] }),
              ],
            }),
          ],
        }),
      ],
    }));
  }

  if (profile.has_horizontal_rule) {
    children.push(new Paragraph({
      border: { bottom: { color: "111111", size: 6, style: BorderStyle.SINGLE } },
      spacing: { before: 180, after: 220 },
      children: [new TextRun({ text: "" })],
    }));
  }

  const heading = (text: string) =>
    new Paragraph({
      spacing: { before: 220, after: 90 },
      children: [new TextRun({ text: headingCaps ? text.toUpperCase() : text, font, size: headingSize, bold: true, italics: profile.heading_style === "academic" && text.startsWith("I.") })],
    });
  const verdictBox = () =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              borders: cellBorder,
              shading: { fill: "F7F7F7" },
              children: [
                new Paragraph({ children: [new TextRun({ text: "SYNTHESE", font: sans, size: 18, bold: true, color: muted })] }),
                new Paragraph({ children: [new TextRun({ text: "Message principal ou point d'ouverture.", font, size: bodySize + 2, bold: true })] }),
              ],
            }),
          ],
        }),
      ],
    });
  const body = (text: string) =>
    new Paragraph({
      spacing: { after: paraAfter },
      alignment: profile.layout === "two_columns" ? AlignmentType.JUSTIFIED : AlignmentType.LEFT,
      children: [new TextRun({ text, font, size: bodySize })],
    });

  const intro = profile.visual_summary || "Style extrait du moodboard selectionne.";
  if (profile.direction_id === "visual_memo") {
    children.push(verdictBox());
  }
  if (profile.direction_id === "editorial_two_columns") {
    const invisibleBorder = {
      top: { style: BorderStyle.SINGLE, size: 1, color: "FFFFFF" },
      bottom: { style: BorderStyle.SINGLE, size: 1, color: "FFFFFF" },
      left: { style: BorderStyle.SINGLE, size: 1, color: "FFFFFF" },
      right: { style: BorderStyle.SINGLE, size: 1, color: "FFFFFF" },
    };
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 220 },
      children: [new TextRun({ text: "Sous-titre editorial ou question centrale", font, size: bodySize + 2, italics: true, color: muted })],
    }));
    children.push(new Paragraph({
      border: {
        top: { color: "111111", size: 4, style: BorderStyle.SINGLE },
        bottom: { color: "111111", size: 4, style: BorderStyle.SINGLE },
      },
      spacing: { before: 120, after: 320 },
      children: [
        new TextRun({ text: "Auteur", font, size: bodySize, bold: true }),
        new TextRun({ text: " - Organisation - References", font, size: bodySize }),
      ],
    }));
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: invisibleBorder,
              children: [
                heading("I. Premiere analyse"),
                body(intro),
                body("Les paragraphes sont compacts, justifies et organises pour une lecture dense."),
                body("Cette colonne illustre la mise en forme principale, sans tableau automatique ajoute en fin de document."),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: invisibleBorder,
              children: [
                heading("II. Portee pratique"),
                body("La seconde colonne accueille les consequences, les recommandations et les points de discussion."),
                body("Citation ou extrait important mis en evidence en italique, dans un style plus proche d'une note publiee."),
              ],
            }),
          ],
        }),
      ],
    }));
    const doctrineDoc = new Document({
      sections: [{
        properties: { page: { margin } },
        children,
      }],
    });
    return normalizeDocxZipPaths(await Packer.toBuffer(doctrineDoc));
  }
  if (profile.layout === "two_columns") {
    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: cellBorder,
              children: [
                heading("I. Faits et contexte"),
                body(intro),
                body("Cette colonne illustre le rendu dense attendu pour un document structure."),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              borders: cellBorder,
              children: [
                heading("II. Analyse"),
                body("La seconde colonne permet de tester la lecture comparative, la longueur des lignes et les espacements."),
                body(`Profil detecte : ${profile.tone}. Densite : ${profile.density}.`),
              ],
            }),
          ],
        }),
      ],
    }));
  } else {
    children.push(heading("Introduction"));
    children.push(body(intro));
    children.push(heading("Faits et contexte"));
    children.push(body("La presente section illustre la densite typographique, les marges, la hierarchie des titres et la lisibilite generale du style selectionne."));
  }

  children.push(heading("Tableau compact"));
  const tableFontSize = profile.table_style === "compact" ? Math.max(16, bodySize - 3) : bodySize - 1;
  children.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        tableHeader: true,
        children: ["Sujet", "Statut", "Description"].map((header) => new TableCell({
          borders: cellBorder,
          shading: { fill: headerFill },
          children: [new Paragraph({ children: [new TextRun({ text: header, font, size: tableFontSize, bold: true })] })],
        })),
      }),
      ...[
        ["Point cle", "Ouvert", "Description courte pour visualiser le rendu."],
        ["Information", "A suivre", "Texte exemple sans domaine impose."],
      ].map((row) => new TableRow({
        children: row.map((cell) => new TableCell({
          borders: cellBorder,
          children: [new Paragraph({ children: [new TextRun({ text: cell, font, size: tableFontSize })] })],
        })),
      })),
    ],
  }));

  children.push(heading("Conclusion"));
  children.push(body(`Ce DOCX a ete reconstruit depuis le moodboard selectionne. Profil : ${profile.layout}, ${profile.density}, ${profile.heading_style}, tableau ${profile.table_style}.`));

  const doc = new Document({
    sections: [{
      properties: { page: { margin } },
      children,
    }],
  });
  return normalizeDocxZipPaths(await Packer.toBuffer(doc));
}

atelierRouter.post("/test-docx", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const startedAt = Date.now();
    const { style_title, profile, selected_image_data_url, selected_direction_id, prompt, notes } = req.body as {
      style_title?: string;
      profile?: Record<string, unknown>;
      selected_image_data_url?: string;
      selected_direction_id?: string;
      prompt?: string;
      notes?: string;
    };
    const styleTitle = style_title?.trim() || "Template DOCX test";
    console.info("[atelier] test_docx_start", {
      user_id: userId,
      style_title: styleTitle,
      has_image: !!selected_image_data_url?.startsWith("data:image/"),
      image_chars: selected_image_data_url?.length ?? 0,
    });
    let extractedProfile: AtelierStyleProfile | undefined;
    if (selected_image_data_url?.startsWith("data:image/")) {
      const visionStartedAt = Date.now();
      const settings = await getUserModelSettings(userId, createServerSupabase());
      const openaiApiKey = settings.api_keys.openai?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
      if (!openaiApiKey) return void res.status(400).json({ detail: "Configure an OpenAI API key first." });
      const atelierModel = resolveAtelierOpenAIModel(settings.tabular_model);
      console.info("[atelier] test_docx_vision_start", {
        user_id: userId,
        style_title: styleTitle,
        model: atelierModel,
        configured_model: settings.tabular_model,
      });
      extractedProfile = await analyzeMoodboardStyle({
        imageDataUrl: selected_image_data_url,
        prompt: prompt?.trim() ?? "",
        notes: notes?.trim() ?? "",
        apiKey: openaiApiKey,
        model: atelierModel,
      });
      extractedProfile = mergeDirectionProfile(extractedProfile, selected_direction_id);
      console.info("[atelier] test_docx_vision_done", {
        user_id: userId,
        elapsed_ms: Date.now() - visionStartedAt,
        profile: extractedProfile,
      });
    } else {
      extractedProfile = normalizeStyleProfile(profile);
      extractedProfile = mergeDirectionProfile(extractedProfile, selected_direction_id);
      console.info("[atelier] test_docx_no_image_profile", {
        user_id: userId,
        profile: extractedProfile,
      });
    }
    const buffer = await renderAtelierStyleDocx(styleTitle, extractedProfile);

    console.info("[atelier] test_docx_done", {
      user_id: userId,
      elapsed_ms: Date.now() - startedAt,
      bytes: buffer.byteLength,
    });
    res.json({
      filename: `${styleTitle.replace(/[\\/:*?"<>|]+/g, " ").trim() || "template-test"}.docx`,
      mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      base64: buffer.toString("base64"),
      style_profile: extractedProfile,
    });
  } catch (error) {
    console.error("[atelier] test_docx_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

atelierRouter.post("/test-docx-docwow", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const startedAt = Date.now();
    const { style_title, html } = req.body as { style_title?: string; html?: string };
    const styleTitle = style_title?.trim() || "Atelier Docwow test";
    if (!html?.trim()) return void res.status(400).json({ detail: "html is required" });
    if (!isAtelierHtmlWithinLimit(html)) return void res.status(400).json({ detail: "html is too large for the Atelier Docwow POC." });

    console.info("[atelier] test_docx_docwow_start", {
      user_id: userId,
      style_title: styleTitle,
      html_length: html.length,
    });
    const result = await runDocwowHtmlToDocx({ html, title: styleTitle });
    console.info("[atelier] test_docx_docwow_done", {
      user_id: userId,
      elapsed_ms: Date.now() - startedAt,
      bytes: result.bytes,
    });
    res.json(result);
  } catch (error) {
    console.error("[atelier] test_docx_docwow_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

atelierRouter.post("/templateize-html", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const startedAt = Date.now();
    const { html, source, image_data_url } = req.body as {
      html?: string;
      source?: "image" | "prompt" | "html";
      image_data_url?: string;
    };
    if (!html?.trim()) return void res.status(400).json({ detail: "html is required" });
    if (!isAtelierHtmlWithinLimit(html)) return void res.status(400).json({ detail: "html is too large for the Atelier templateizer." });

    const settings = await getUserModelSettings(userId, createServerSupabase());
    const openaiApiKey = settings.api_keys.openai?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
    console.info("[atelier] templateize_html_start", {
      user_id: userId,
      source: source ?? "html",
      html_length: html.length,
      model: settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL,
    });
    const templateHtml = await addHiddenCanvasVariablesTechnicalPass({
      html,
      model: settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL,
      apiKeys: settings.api_keys,
      source: source ?? "html",
      imageDataUrl: source === "image" ? image_data_url : undefined,
      openaiApiKey: source === "image" ? openaiApiKey : undefined,
    });
    const variables = extractTemplateVariables(templateHtml);
    const zones = extractTemplateZones(templateHtml);
    console.info("[atelier] templateize_html_done", {
      user_id: userId,
      elapsed_ms: Date.now() - startedAt,
      html_length: templateHtml.length,
      variables,
      zones,
    });
    res.json({ html: templateHtml, variables, zones });
  } catch (error) {
    console.error("[atelier] templateize_html_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

atelierRouter.post("/apply-font", requireAuth, async (req, res) => {
  try {
    const { html, font } = req.body as { html?: string; font?: string };
    if (!html?.trim()) return void res.status(400).json({ detail: "html is required" });
    if (!isAtelierHtmlWithinLimit(html)) return void res.status(400).json({ detail: "html is too large for the Atelier font tool." });
    const fontKey = font && font in MIKE_DOCUMENT_FONTS ? font : "latex";
    res.json({ html: applyLocalDocumentFont(html, fontKey), font: fontKey });
  } catch (error) {
    console.error("[atelier] apply_font_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

atelierRouter.post("/edit-html", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const startedAt = Date.now();
    const { html, prompt, preserve_variables, output_format } = req.body as {
      html?: string;
      prompt?: string;
      preserve_variables?: boolean;
      output_format?: string;
    };
    if (!html?.trim()) return void res.status(400).json({ detail: "html is required" });
    if (!prompt?.trim()) return void res.status(400).json({ detail: "prompt is required" });
    if (!isAtelierHtmlWithinLimit(html)) return void res.status(400).json({ detail: "html is too large for the Atelier editor." });
    if (prompt.length > 4_000) return void res.status(400).json({ detail: "prompt is too long for the Atelier editor." });

    const settings = await getUserModelSettings(userId, createServerSupabase());
    const configuredModel = settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL;
    const model = resolveModel(configuredModel, configuredModel);
    const preserveVariables = preserve_variables !== false;
    const beforeVariables = extractTemplateVariables(html);
    const beforeZones = extractTemplateZones(html);
    console.info("[atelier] edit_html_start", {
      user_id: userId,
      model,
      preserve_variables: preserveVariables,
      html_length: html.length,
      prompt_length: prompt.length,
      zones: beforeZones.length,
      variables: beforeVariables,
    });

    const output = await completeText({
      model,
      apiKeys: settings.api_keys,
      maxTokens: 12000,
      systemPrompt: `You are Mike's HTML template editor.
Return only a complete HTML document. No markdown.

Goal:
- Modify the provided HTML according to the user's instruction.
- Preserve the visual document nature: clean HTML/CSS, no external assets, no scripts.
- Do not rewrite the whole document if a targeted edit is enough.

Variable safety mode:
${preserveVariables
  ? `- PRESERVE VARIABLES IS ON.
- Preserve every existing neutral Mike zone: data-mike-zone-id, data-mike-zone-kind, data-mike-zone-label, and data-mike-zone-required.
- You may move a zoned element only if the zone attributes stay attached to the same logical visual slot.
- Do not rename existing zone ids.
- Do not create new legacy bindings: data-mike-bind, data-mike-bind-html, {{variables}}, or {{{variables}}}.
- If the input only contains legacy bindings and no neutral zones, keep the visual layout and prefer converting the edited HTML to neutral data-mike-zone-* zones after the edit.`
  : `- PRESERVE VARIABLES IS OFF.
- You may simplify, rename, remove, or recreate Mike bindings if useful.
- Still avoid visible unresolved {{variables}} unless the user explicitly asks for visible placeholders.`}

Rules:
- Keep the final HTML valid and complete.
- If the format is A4, keep a print-safe A4 page with normal margins, not generous margins.
- If the user asks for style changes, change typography, spacing, hierarchy, colors, columns, tables, or section rhythm.
- If the user asks for content changes, use neutral placeholder content only; never add real personal data.`,
      user: `Output format: ${normalizeAtelierOutputFormat(output_format)}

User modification request:
${prompt.trim()}

HTML:
${html}`,
    });
    let edited = extractHtmlDocument(output);
    edited = normalizeAtelierOutputFormat(output_format) === "a4" ? enforceA4HtmlFrame(edited) : injectLocalPremiumFonts(edited);

    let afterVariables = extractTemplateVariables(edited);
    let afterZones = extractTemplateZones(edited);
    let convertedLegacyVariablesToZones = false;
    if (preserveVariables && beforeZones.length === 0 && afterZones.length === 0 && (afterVariables.escaped.length > 0 || afterVariables.raw.length > 0)) {
      const converted = await addHiddenCanvasVariablesTechnicalPass({
        html: edited,
        model,
        apiKeys: settings.api_keys,
        source: "html",
      });
      const convertedZones = extractTemplateZones(converted);
      const convertedVariables = extractTemplateVariables(converted);
      if (convertedZones.length > 0 && convertedVariables.escaped.length === 0 && convertedVariables.raw.length === 0) {
        edited = converted;
        afterZones = convertedZones;
        afterVariables = convertedVariables;
        convertedLegacyVariablesToZones = true;
      }
    }
    if (preserveVariables) {
      const missingZones = beforeZones
        .map((zone) => zone.id)
        .filter((id) => !afterZones.some((zone) => zone.id === id));
      const missingEscaped = convertedLegacyVariablesToZones ? [] : beforeVariables.escaped.filter((name) => !afterVariables.escaped.includes(name));
      const missingRaw = convertedLegacyVariablesToZones ? [] : beforeVariables.raw.filter((name) => !afterVariables.raw.includes(name));
      if (missingZones.length || missingEscaped.length || missingRaw.length) {
        return void res.status(422).json({
          detail: `HTML edit removed protected Mike binding(s): ${[
            missingZones.length ? `zones ${missingZones.join(", ")}` : "",
            missingEscaped.length ? `text variables ${missingEscaped.join(", ")}` : "",
            missingRaw.length ? `html variables ${missingRaw.join(", ")}` : "",
          ].filter(Boolean).join("; ")}`,
        });
      }
    }

    console.info("[atelier] edit_html_done", {
      user_id: userId,
      elapsed_ms: Date.now() - startedAt,
      html_length: edited.length,
      zones: afterZones.length,
      variables: afterVariables,
    });
    res.json({ html: edited, variables: afterVariables, zones: afterZones });
  } catch (error) {
    console.error("[atelier] edit_html_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

atelierRouter.post("/check-html-template", requireAuth, async (req, res) => {
  try {
    const { html } = req.body as { html?: string };
    if (!html?.trim()) return void res.status(400).json({ detail: "html is required" });
    if (!isAtelierHtmlWithinLimit(html)) return void res.status(400).json({ detail: "html is too large for the Atelier template checker." });
    const variables = extractTemplateVariables(html);
    const zones = extractTemplateZones(html);
    const unknown = [...variables.escaped, ...variables.raw];
    res.json({
      variables,
      zones,
      has_mike_variables: variables.escaped.length > 0 || variables.raw.length > 0,
      has_mike_zones: zones.length > 0,
      unknown_variables: Array.from(new Set(unknown)).sort(),
      is_standard: unknown.length === 0 && zones.every((zone) => MIKE_ZONE_KINDS.has(zone.kind)),
    });
  } catch (error) {
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

atelierRouter.post("/docwow-html-from-image", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const startedAt = Date.now();
    const { selected_image_data_url, prompt, notes, direction_title, moodboard_prompt, output_format, add_variables } = req.body as {
      selected_image_data_url?: string;
      prompt?: string;
      notes?: string;
      direction_title?: string;
      moodboard_prompt?: string;
      output_format?: string;
      add_variables?: boolean;
    };
    if (!selected_image_data_url?.startsWith("data:image/")) {
      return void res.status(400).json({ detail: "selected_image_data_url is required" });
    }

    const settings = await getUserModelSettings(userId, createServerSupabase());
    const openaiApiKey = settings.api_keys.openai?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
    if (!openaiApiKey) return void res.status(400).json({ detail: "Configure an OpenAI API key first." });

    const atelierModel = resolveAtelierOpenAIModel(settings.tabular_model);
    console.info("[atelier] docwow_html_from_image_start", {
      user_id: userId,
      image_chars: selected_image_data_url.length,
      direction_title: direction_title ?? null,
      model: atelierModel,
      configured_model: settings.tabular_model,
    });
    const outputFormat = normalizeAtelierOutputFormat(output_format);
    const generatedHtml = await generateDocwowCompatibleHtmlFromImage({
      imageDataUrl: selected_image_data_url,
      prompt: prompt?.trim() ?? "",
      notes: notes?.trim() ?? "",
      directionTitle: direction_title?.trim() || "Moodboard",
      moodboardPrompt: moodboard_prompt?.trim() || undefined,
      apiKey: openaiApiKey,
      model: atelierModel,
      outputFormat,
    });
    const rawHtml = outputFormat === "a4" ? enforceA4HtmlFrame(generatedHtml) : injectLocalPremiumFonts(generatedHtml);
    const shouldAddVariables = add_variables !== false;
    const html = shouldAddVariables
      ? await addHiddenCanvasVariablesTechnicalPass({
        html: rawHtml,
        model: settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL,
        apiKeys: settings.api_keys,
        source: "image",
        imageDataUrl: selected_image_data_url,
        openaiApiKey,
      })
      : rawHtml;
    const variables = extractTemplateVariables(html);
    const zones = extractTemplateZones(html);
    console.info("[atelier] docwow_html_from_image_done", {
      user_id: userId,
      elapsed_ms: Date.now() - startedAt,
      raw_html_length: rawHtml.length,
      html_length: html.length,
      variables,
      zones,
    });
    res.json({ html, variables, zones });
  } catch (error) {
    console.error("[atelier] docwow_html_from_image_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

atelierRouter.post("/docwow-html-from-prompt", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const startedAt = Date.now();
    const { prompt, notes, output_format } = req.body as { prompt?: string; notes?: string; output_format?: string };
    if (!prompt?.trim()) return void res.status(400).json({ detail: "prompt is required" });

    const settings = await getUserModelSettings(userId, createServerSupabase());
    const openaiApiKey = settings.api_keys.openai?.trim() || process.env.OPENAI_API_KEY?.trim() || "";
    if (!openaiApiKey) return void res.status(400).json({ detail: "Configure an OpenAI API key first." });

    const atelierModel = resolveAtelierOpenAIModel(settings.tabular_model);
    console.info("[atelier] docwow_html_from_prompt_start", {
      user_id: userId,
      prompt_length: prompt.length,
      notes_length: notes?.length ?? 0,
      model: atelierModel,
      configured_model: settings.tabular_model,
    });
    const outputFormat = normalizeAtelierOutputFormat(output_format);
    const generatedHtml = await generateDocwowCompatibleHtmlFromPrompt({
      prompt: prompt.trim(),
      notes: notes?.trim() ?? "",
      apiKey: openaiApiKey,
      model: atelierModel,
      outputFormat,
    });
    const rawHtml = outputFormat === "a4" ? enforceA4HtmlFrame(generatedHtml) : injectLocalPremiumFonts(generatedHtml);
    const html = await addHiddenCanvasVariablesTechnicalPass({
      html: rawHtml,
      model: settings.tabular_model || PROMPT_OPTIMIZER_DEFAULT_MODEL,
      apiKeys: settings.api_keys,
      source: "prompt",
    });
    console.info("[atelier] docwow_html_from_prompt_done", {
      user_id: userId,
      elapsed_ms: Date.now() - startedAt,
      raw_html_length: rawHtml.length,
      html_length: html.length,
      variables: extractTemplateVariables(html),
    });
    res.json({ html });
  } catch (error) {
    console.error("[atelier] docwow_html_from_prompt_error", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});
