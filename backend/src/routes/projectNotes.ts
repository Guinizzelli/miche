import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { checkProjectAccess } from "../lib/access";
import { createServerSupabase } from "../lib/supabase";
import {
  downloadFile,
  getSignedUrl,
  projectNotePdfKey,
  projectNoteTexKey,
  uploadFile,
} from "../lib/storage";
import { loadActiveVersion } from "../lib/documentVersions";
import { extractDocxBodyText } from "../lib/docxTrackedChanges";
import { extractPdfText } from "../lib/chatTools";
import { completeText, DEFAULT_MAIN_MODEL, resolveModel } from "../lib/llm";
import { getUserApiKeys } from "../lib/userSettings";

export const projectNotesRouter = Router({ mergeParams: true });
const execFileAsync = promisify(execFile);

type Db = ReturnType<typeof createServerSupabase>;

type NoteTemplate = "legal_memo" | "synthesis" | "timeline";

type ProjectNote = {
  id: string;
  project_id: string;
  user_id: string;
  title: string;
  template: NoteTemplate;
  prompt: string | null;
  source_document_ids: string[];
  typst_template_document_id?: string | null;
  typst_source: string;
  pdf_storage_path: string | null;
  typ_storage_path: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
};

const TEMPLATE_LABELS: Record<NoteTemplate, string> = {
  legal_memo: "MÃ©mo juridique",
  synthesis: "Fiche de synthÃ¨se",
  timeline: "Chronologie / procÃ©dure",
};

type CompileExecError = Error & {
  stdout?: string | Buffer;
  stderr?: string | Buffer;
  code?: string | number;
};

function parseTemplate(value: unknown): NoteTemplate {
  return value === "synthesis" || value === "timeline"
    ? value
    : "legal_memo";
}

function cleanTitle(value: unknown): string {
  const title = typeof value === "string" ? value.trim() : "";
  return title.slice(0, 160) || "Nouvelle note";
}

function cleanPrompt(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 20_000) : "";
}

function parseDocumentIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    .map((id) => id.trim()))];
}

function parseOptionalDocumentId(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

function latexFilename(title: string): string {
  const safe = title.trim().replace(/[\\/:*?"<>|]+/g, "_") || "note";
  return safe.toLowerCase().endsWith(".tex") ? safe : `${safe}.tex`;
}

function pdfFilename(title: string): string {
  const safe = title.trim().replace(/[\\/:*?"<>|]+/g, "_") || "note";
  return safe.toLowerCase().endsWith(".pdf") ? safe : `${safe}.pdf`;
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:latex|tex)?\s*([\s\S]*?)\s*```$/i);
  return (match ? match[1] : trimmed).trim();
}

function contentFragmentFromLatex(text: string): string {
  const stripped = stripCodeFence(text);
  const body = stripped.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/i);
  return (body ? body[1] : stripped)
    .replace(/\\documentclass(?:\[[^\]]*\])?\{[^}]+\}\s*/gi, "")
    .replace(/\\usepackage(?:\[[^\]]*\])?\{[^}]+\}\s*/gi, "")
    .replace(/\\begin\{document\}\s*/gi, "")
    .replace(/\\end\{document\}\s*/gi, "")
    .replace(/\\title\{[\s\S]*?\}\s*/gi, "")
    .replace(/\\author\{[\s\S]*?\}\s*/gi, "")
    .replace(/\\date\{[\s\S]*?\}\s*/gi, "")
    .replace(/\\maketitle\s*/gi, "")
    .trim();
}

function insertGeneratedContentIntoTemplate(template: string, content: string): string | null {
  const markers = [
    "{{MICHELLE_CONTENT}}",
    "{{michelle_content}}",
    "% MICHELLE_CONTENT",
    "%% MICHELLE_CONTENT",
    "\\MichelleContent{}",
    "\\MichelleContent",
  ];
  for (const marker of markers) {
    if (template.includes(marker)) {
      return template.replace(marker, content);
    }
  }

  const endDocument = /\\end\{document\}/i;
  if (endDocument.test(template)) {
    return template.replace(endDocument, `${content}\n\n\\end{document}`);
  }
  return null;
}

function injectGeneratedContentOrPreserveTemplate(template: string, content: string): string {
  const injected = insertGeneratedContentIntoTemplate(template, content);
  if (injected) return injected;

  console.warn("[project-notes] LaTeX template has no insertion marker and no \\end{document}; preserving template", {
    templatePreview: template.slice(0, 300),
    contentPreview: content.slice(0, 300),
  });
  return template;
}

function escapeLatex(value: string): string {
  return value
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([{}#$%&_])/g, "\\$1")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/~/g, "\\textasciitilde{}");
}

function fallbackLatex(title: string, prompt: string, sources: SourceContext[]): string {
  const sourceItems = sources.length
    ? sources.map((s) => `\\item ${escapeLatex(s.filename)}`).join("\n")
    : "\\item Aucune source documentaire sÃ©lectionnÃ©e";
  return `\\documentclass[11pt,a4paper]{article}
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage[french]{babel}
\\usepackage{lmodern}
\\usepackage{geometry}
\\usepackage{enumitem}
\\geometry{margin=2.2cm}
\\setlist{itemsep=0.25em}

\\title{${escapeLatex(title)}}
\\date{}

\\begin{document}
\\maketitle

\\section*{Objet}
${escapeLatex(prompt || "Note gÃ©nÃ©rÃ©e sans consigne dÃ©taillÃ©e.")}

\\section*{SynthÃ¨se}
Ã€ complÃ©ter.

\\section*{Analyse}
Ã€ complÃ©ter.

\\section*{Sources}
\\begin{itemize}
${sourceItems}
\\end{itemize}

\\end{document}
`;
}

function makeTectonicCompatibleLatex(source: string): {
  source: string;
  warning: string | null;
} {
  let next = source;
  const changes: string[] = [];

  const replacePackage = (packageName: string, replacement: string | null) => {
    const pattern = new RegExp(
      String.raw`\\usepackage(?:\[[^\]]*\])?\{${packageName}\}\s*`,
      "gi",
    );
    if (pattern.test(next)) {
      next = next.replace(pattern, replacement ? `\\usepackage{${replacement}}\n` : "");
      changes.push(
        replacement
          ? `package ${packageName} remplacé par ${replacement}`
          : `package ${packageName} retiré`,
      );
    }
  };

  const dedupePackage = (packageName: string) => {
    const pattern = new RegExp(
      String.raw`\\usepackage(?:\[[^\]]*\])?\{${packageName}\}\s*`,
      "gi",
    );
    let seen = false;
    let removed = 0;
    next = next.replace(pattern, (match) => {
      if (!seen) {
        seen = true;
        return match;
      }
      removed += 1;
      return "";
    });
    if (removed) {
      changes.push(`doublon ${packageName} retiré`);
    }
  };

  const removeStandaloneOptions = (optionNames: string[]) => {
    const blocked = new Set(optionNames.map((option) => option.toLowerCase()));
    const cleanOptions = (rawOptions: string) => {
      const options = rawOptions
        .split(",")
        .map((option) => option.trim())
        .filter(Boolean);
      const removedOptions: string[] = [];
      const cleaned = options.filter((option) => {
        const key = option.split("=")[0]?.trim().toLowerCase();
        const shouldRemove = blocked.has(option.toLowerCase()) || blocked.has(key);
        if (shouldRemove) removedOptions.push(option);
        return !shouldRemove;
      });
      return {
        value: cleaned.join(","),
        removed: removedOptions,
      };
    };

    const cleanBracketCommand = (commandName: string) => {
      const pattern = new RegExp(String.raw`(\\${commandName})\[([^\]]*)\]`, "gi");
      next = next.replace(pattern, (match, command: string, options: string) => {
        const cleaned = cleanOptions(options);
        if (!cleaned.removed.length) return match;
        changes.push(`option(s) ${cleaned.removed.join(", ")} retirée(s) de \\${commandName}`);
        return cleaned.value ? `${command}[${cleaned.value}]` : command;
      });
    };

    const cleanBraceCommand = (commandName: string) => {
      const pattern = new RegExp(String.raw`(\\${commandName})\{([^{}]*)\}`, "gi");
      next = next.replace(pattern, (match, command: string, options: string) => {
        const cleaned = cleanOptions(options);
        if (!cleaned.removed.length) return match;
        changes.push(`option(s) ${cleaned.removed.join(", ")} retirée(s) de \\${commandName}`);
        return `${command}{${cleaned.value}}`;
      });
    };

    cleanBracketCommand("documentclass");
    cleanBracketCommand("usepackage");
    cleanBracketCommand("includegraphics");
    cleanBraceCommand("geometry");
    cleanBraceCommand("hypersetup");
  };

  const replaceExternalImages = () => {
    let removed = 0;
    next = next.replace(
      /\\includegraphics(?:\[[^\]]*\])?\{([^{}]+)\}/gi,
      (_match, filename: string) => {
        removed += 1;
        const safeName = escapeLatex(String(filename).replace(/^["']|["']$/g, ""));
        return `\\fbox{\\footnotesize Image non intégrée: ${safeName}}`;
      },
    );
    if (removed) {
      changes.push(`${removed} image(s) externe(s) remplacée(s) par un placeholder`);
    }
  };

  replacePackage("libertine", "lmodern");
  replacePackage("libertinus", "lmodern");
  replacePackage("libertinust1math", null);
  removeStandaloneOptions(["frame", "border"]);
  replaceExternalImages();
  dedupePackage("xcolor");
  dedupePackage("geometry");
  dedupePackage("babel");
  dedupePackage("fontenc");
  dedupePackage("inputenc");
  dedupePackage("enumitem");

  return {
    source: next,
    warning: changes.length
      ? `Compatibilité Tectonic: ${changes.join(", ")}. Le contenu et les dates du template sont conservés.`
      : null,
  };
}

async function compileLatex(source: string): Promise<Buffer> {
  const workDir = await mkdtemp(path.join(tmpdir(), "michelle-latex-"));
  const texPath = path.join(workDir, "note.tex");
  const pdfPath = path.join(workDir, "note.pdf");
  const tectonicCacheDir = path.join(tmpdir(), "michelle-tectonic-cache");
  await writeFile(texPath, source, "utf8");
  await mkdir(tectonicCacheDir, { recursive: true });

  const tectonicCommand = [
    path.resolve(process.cwd(), "tectonic.exe"),
    path.resolve(process.cwd(), "backend", "tectonic.exe"),
    path.resolve(__dirname, "../../tectonic.exe"),
    "tectonic",
  ].find((candidate) => candidate === "tectonic" || existsSync(candidate)) ?? "tectonic";
  console.info("[project-notes] compileLatex start", {
    workDir,
    cacheDir: tectonicCacheDir,
    tectonicCommand,
    sourceLength: source.length,
    sourcePreview: source.slice(0, 160),
  });
  const attempts = [
    { command: tectonicCommand, args: ["-X", "compile", "note.tex", "--outdir", workDir], repeat: 1 },
    { command: "xelatex", args: ["-interaction=nonstopmode", "-halt-on-error", "note.tex"], repeat: 2 },
    { command: "pdflatex", args: ["-interaction=nonstopmode", "-halt-on-error", "note.tex"], repeat: 2 },
  ];
  const errors: string[] = [];

  try {
    for (const attempt of attempts) {
      try {
        for (let index = 0; index < attempt.repeat; index += 1) {
          await execFileAsync(attempt.command, attempt.args, {
            cwd: workDir,
            env: {
              ...process.env,
              TECTONIC_CACHE_DIR: tectonicCacheDir,
            },
            timeout: 45_000,
            windowsHide: true,
            maxBuffer: 2_000_000,
          });
        }
        const pdf = await readFile(pdfPath);
        console.info("[project-notes] compileLatex success", {
          command: attempt.command,
          byteLength: pdf.byteLength,
        });
        return pdf;
      } catch (error) {
        const execError = error as CompileExecError;
        const message = error instanceof Error ? error.message : String(error);
        const stdout = execError.stdout ? String(execError.stdout).slice(-3_000) : "";
        const stderr = execError.stderr ? String(execError.stderr).slice(-3_000) : "";
        errors.push(
          `${attempt.command}: ${message}${stdout ? `\nstdout:\n${stdout}` : ""}${stderr ? `\nstderr:\n${stderr}` : ""}`,
        );
        console.warn("[project-notes] compileLatex attempt failed", {
          command: attempt.command,
          message,
          stdout: stdout.slice(-1_000),
          stderr: stderr.slice(-1_000),
        });
      }
    }
    throw new Error(
      `Compilation LaTeX impossible. Si aucun moteur n'est disponible, installe tectonic, xelatex ou pdflatex dans le PATH. Détails: ${errors.join(" | ")}`,
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function compileLatexOrFallback(args: {
  latexSource: string;
  fallbackSource: string;
  context: string;
  allowFallbackReplace: boolean;
}): Promise<{ pdf: Buffer; latexSource: string; compileWarning: string | null; fallbackUsed: boolean }> {
  const compatible = makeTectonicCompatibleLatex(args.latexSource);
  try {
    const pdf = await compileLatex(compatible.source);
    return {
      pdf,
      latexSource: compatible.source,
      compileWarning: compatible.warning,
      fallbackUsed: false,
    };
  } catch (primaryError) {
    const primaryMessage = primaryError instanceof Error ? primaryError.message : String(primaryError);
    if (!args.allowFallbackReplace) {
      throw primaryError;
    }
    console.warn("[project-notes] generated LaTeX failed, trying fallback", {
      context: args.context,
      error: primaryMessage.slice(0, 4_000),
      sourcePreview: args.latexSource.slice(0, 1_000),
    });
    try {
      const fallbackCompatible = makeTectonicCompatibleLatex(args.fallbackSource);
      const pdf = await compileLatex(fallbackCompatible.source);
      return {
        pdf,
        latexSource: fallbackCompatible.source,
        compileWarning: `Le LaTeX généré par le modèle était invalide. Michelle a généré le PDF avec un template LaTeX de secours. ${fallbackCompatible.warning ?? ""} Détail initial: ${primaryMessage.slice(0, 1_000)}`,
        fallbackUsed: true,
      };
    } catch (fallbackError) {
      const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
      console.error("[project-notes] fallback LaTeX failed", {
        context: args.context,
        generatedError: primaryMessage.slice(0, 4_000),
        fallbackError: fallbackMessage.slice(0, 4_000),
      });
      throw new Error(
        `Compilation LaTeX impossible. Erreur générée: ${primaryMessage.slice(0, 1_500)} | Erreur fallback: ${fallbackMessage.slice(0, 1_500)}`,
      );
    }
  }
}

async function saveLatexSource(args: {
  userId: string;
  projectId: string;
  noteId: string;
  title: string;
  latexSource: string;
}) {
  const texKey = projectNoteTexKey(args.userId, args.projectId, args.noteId);
  const texBuffer = Buffer.from(args.latexSource, "utf8");
  await uploadFile(
    texKey,
    texBuffer.buffer.slice(texBuffer.byteOffset, texBuffer.byteOffset + texBuffer.byteLength) as ArrayBuffer,
    "text/x-tex; charset=utf-8",
  );
  console.info("[project-notes] saved LaTeX source", {
    noteId: args.noteId,
    texKey,
    byteLength: texBuffer.byteLength,
  });
  return texKey;
}

async function savePdf(args: {
  userId: string;
  projectId: string;
  noteId: string;
  pdf: Buffer;
}) {
  const pdfKey = projectNotePdfKey(args.userId, args.projectId, args.noteId);
  await uploadFile(
    pdfKey,
    args.pdf.buffer.slice(args.pdf.byteOffset, args.pdf.byteOffset + args.pdf.byteLength) as ArrayBuffer,
    "application/pdf",
  );
  console.info("[project-notes] saved PDF", {
    noteId: args.noteId,
    pdfKey,
    byteLength: args.pdf.byteLength,
  });
  return pdfKey;
}

async function withUrls(note: ProjectNote) {
  const [pdf_url, pdf_download_url, tex_url] = await Promise.all([
    note.pdf_storage_path
      ? getSignedUrl(note.pdf_storage_path, 3600, pdfFilename(note.title), "inline")
      : Promise.resolve(null),
    note.pdf_storage_path
      ? getSignedUrl(note.pdf_storage_path, 3600, pdfFilename(note.title), "attachment")
      : Promise.resolve(null),
    note.typ_storage_path
      ? getSignedUrl(note.typ_storage_path, 3600, latexFilename(note.title))
      : Promise.resolve(null),
  ]);
  return {
    ...note,
    latex_template_document_id: note.typst_template_document_id ?? null,
    latex_source: note.typst_source,
    tex_storage_path: note.typ_storage_path,
    pdf_url,
    pdf_download_url,
    tex_url,
    typ_url: tex_url,
  };
}

async function loadNote(
  db: Db,
  projectId: string,
  noteId: string,
): Promise<ProjectNote | null> {
  const { data } = await db
    .from("project_notes")
    .select("*")
    .eq("project_id", projectId)
    .eq("id", noteId)
    .maybeSingle();
  return (data as ProjectNote | null) ?? null;
}

type SourceContext = {
  id: string;
  filename: string;
  file_type: string | null;
  text: string;
};

type LatexTemplateContext = {
  id: string;
  filename: string;
  text: string;
};

function isLatexDocument(doc: { filename: string; file_type: string | null }) {
  return doc.file_type === "tex" || doc.filename.toLowerCase().endsWith(".tex");
}

async function loadSourceContexts(
  db: Db,
  projectId: string,
  documentIds: string[],
): Promise<SourceContext[]> {
  if (documentIds.length === 0) return [];
  const { data: docs } = await db
    .from("documents")
    .select("id, filename, file_type, status")
    .eq("project_id", projectId)
    .in("id", documentIds);

  const contexts: SourceContext[] = [];
  for (const doc of (docs ?? []) as {
    id: string;
    filename: string;
    file_type: string | null;
    status: string;
  }[]) {
    if (doc.status !== "ready") continue;
    const active = await loadActiveVersion(doc.id, db);
    if (!active?.storage_path) continue;
    const raw = await downloadFile(active.storage_path);
    if (!raw) continue;
    let text = "";
    if (doc.file_type === "pdf") {
      text = await extractPdfText(raw);
    } else if (doc.file_type === "tex" || doc.file_type === "typ") {
      text = Buffer.from(raw).toString("utf8");
    } else {
      text = await extractDocxBodyText(Buffer.from(raw));
      if (!text) {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ buffer: Buffer.from(raw) });
        text = result.value;
      }
    }
    contexts.push({
      id: doc.id,
      filename: doc.filename,
      file_type: doc.file_type,
      text: text.slice(0, 40_000),
    });
  }
  return contexts;
}

async function loadLatexTemplateContext(
  db: Db,
  projectId: string,
  documentId: string | null,
): Promise<LatexTemplateContext | null> {
  if (!documentId) return null;
  const { data: doc } = await db
    .from("documents")
    .select("id, filename, file_type, status")
    .eq("project_id", projectId)
    .eq("id", documentId)
    .maybeSingle();

  const typedDoc = doc as {
    id: string;
    filename: string;
    file_type: string | null;
    status: string;
  } | null;
  if (!typedDoc || typedDoc.status !== "ready" || !isLatexDocument(typedDoc)) {
    throw new Error("Le template LaTeX doit Ãªtre un document .tex prÃªt dans ce projet.");
  }

  const active = await loadActiveVersion(typedDoc.id, db);
  if (!active?.storage_path) {
    throw new Error("Le template LaTeX n'a pas de version active lisible.");
  }
  const raw = await downloadFile(active.storage_path);
  if (!raw) {
    throw new Error("Impossible de lire le template LaTeX.");
  }
  return {
    id: typedDoc.id,
    filename: typedDoc.filename,
    text: Buffer.from(raw).toString("utf8").slice(0, 80_000),
  };
}

function buildGenerationPrompt(args: {
  projectName: string;
  cmNumber: string | null;
  title: string;
  template: NoteTemplate;
  latexTemplate: LatexTemplateContext | null;
  templateInjectionMode: boolean;
  prompt: string;
  sources: SourceContext[];
}) {
  const sourceBlocks = args.sources
    .map(
      (source, index) =>
        `SOURCE ${index + 1}: ${source.filename}\n${source.text || "(No text extracted.)"}`,
    )
    .join("\n\n---\n\n");
  const sourcesList = args.sources.length
    ? args.sources.map((source) => `- ${source.filename}`).join("\n")
    : "- Aucune source documentaire sélectionnée";

  return `Tu génères une note juridique en LaTeX pour l'application Michelle.

${args.templateInjectionMode
  ? `Mode template strict ACTIVÉ.
Retourne UNIQUEMENT le contenu LaTeX à injecter dans le template. Aucun préambule, aucun \\documentclass, aucun \\begin{document}, aucun \\end{document}, aucun \\maketitle, aucun markdown, aucune explication.
Le backend injectera ce contenu dans le template sans modifier le reste. Tu ne dois donc PAS recopier, modifier, supprimer ou réécrire les dates, titres, headers, footers, commandes, styles ou textes statiques du template.`
  : `Retourne UNIQUEMENT un fichier LaTeX complet et valide. Aucun markdown, aucune clôture de bloc, aucune explication.`}

${args.latexTemplate
  ? `Template LaTeX fourni: ${args.latexTemplate.filename}
Règles impératives de fidélité au template:
- Conserve littéralement toute date présente dans le template.
- Conserve littéralement les titres, sous-titres, métadonnées, auteurs, numéros de dossier, en-têtes, pieds de page, commandes personnalisées, styles, marges et espacements.
- Ne modifie jamais le préambule du template sauf instruction explicite de l'utilisateur.
- Ne traite jamais le contenu d'exemple du template comme une source juridique.
- Si le template contient un marqueur {{MICHELLE_CONTENT}}, % MICHELLE_CONTENT ou \\MichelleContent, considère que c'est le seul emplacement autorisé pour le contenu généré.

SOURCE DU TEMPLATE LATEX:
${args.latexTemplate.text}`
  : "Aucun template LaTeX personnalisé fourni."}

Contraintes LaTeX:
- Utilise un préambule autonome avec \\documentclass[11pt,a4paper]{article} uniquement si le mode template strict est désactivé.
- Utilise uniquement ces packages: inputenc, fontenc, babel, lmodern, geometry, enumitem. N'ajoute aucun autre package.
- N'utilise pas d'images, TikZ, minted, hyperref, fontspec, microtype, fancyhdr, xcolor, tables complexes ni commandes nécessitant des packages non listés.
- Si aucun template LaTeX n'est fourni, applique une marge de 2.2cm.
- Échappe correctement les caractères spéciaux LaTeX dans le contenu juridique.
- Utilise \\section*{}, \\subsection*{} et des listes simples quand c'est utile.
- N'utilise pas de citations détaillées. Ajoute une section finale "Sources" avec cette liste exacte:
${sourcesList}
- Ne fabrique pas de faits depuis les documents. Si une information manque, indique sobrement qu'elle n'apparaît pas dans les sources.

Projet: ${args.projectName}${args.cmNumber ? ` (#${args.cmNumber})` : ""}
Titre demandé: ${args.title}
Template: ${TEMPLATE_LABELS[args.template]}
Consigne utilisateur:
${args.prompt || "(Aucune consigne supplémentaire.)"}

Documents disponibles:
${sourceBlocks || "(Aucun document source.)"}
`;
}
projectNotesRouter.get("/diagnostics/latex", requireAuth, async (_req, res) => {
  console.info("[project-notes] diagnostics latex hit");
  const source = fallbackLatex("Diagnostic LaTeX Michelle", "Test de compilation Tectonic.", []);
  try {
    const pdf = await compileLatex(source);
    res.json({
      ok: true,
      pdf_bytes: pdf.byteLength,
      cache_dir: path.join(tmpdir(), "michelle-tectonic-cache"),
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
      cache_dir: path.join(tmpdir(), "michelle-tectonic-cache"),
    });
  }
});

projectNotesRouter.get("/", requireAuth, async (req, res) => {
  console.info("[project-notes] list hit", { projectId: req.params.projectId });
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });

  const { data, error } = await db
    .from("project_notes")
    .select("*")
    .eq("project_id", projectId)
    .order("updated_at", { ascending: false });
  if (error) return void res.status(500).json({ detail: error.message });
  res.json(await Promise.all(((data ?? []) as ProjectNote[]).map(withUrls)));
});

projectNotesRouter.post("/", requireAuth, async (req, res) => {
  console.info("[project-notes] create hit", {
    projectId: req.params.projectId,
    title: req.body?.title,
    sourceCount: Array.isArray(req.body?.source_document_ids) ? req.body.source_document_ids.length : 0,
    hasLatexTemplate: Boolean(req.body?.latex_template_document_id || req.body?.typst_template_document_id),
    engine: "latex-template-strict-v2",
  });
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });

  const title = cleanTitle(req.body?.title);
  const prompt = cleanPrompt(req.body?.prompt);
  const template = parseTemplate(req.body?.template);
  const latexTemplateDocumentId =
    parseOptionalDocumentId(req.body?.latex_template_document_id) ??
    parseOptionalDocumentId(req.body?.typst_template_document_id);
  const documentIds = parseDocumentIds(req.body?.source_document_ids).filter(
    (id) => id !== latexTemplateDocumentId,
  );
  const model = resolveModel(
    typeof req.body?.model === "string" ? req.body.model : undefined,
    DEFAULT_MAIN_MODEL,
  );

  let latexTemplate: LatexTemplateContext | null = null;
  let sources: SourceContext[] = [];
  let apiKeys: Awaited<ReturnType<typeof getUserApiKeys>>;
  let project: { name?: string; cm_number?: string | null } | null = null;
  try {
    const [projectResult, loadedTemplate, loadedSources, loadedApiKeys] = await Promise.all([
      db.from("projects").select("name, cm_number").eq("id", projectId).single(),
      loadLatexTemplateContext(db, projectId, latexTemplateDocumentId),
      loadSourceContexts(db, projectId, documentIds),
      getUserApiKeys(userId, db),
    ]);
    project = projectResult.data as { name?: string; cm_number?: string | null } | null;
    latexTemplate = loadedTemplate;
    sources = loadedSources;
    apiKeys = loadedApiKeys;
  } catch (error) {
    return void res.status(400).json({
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const templateInjectionMode = Boolean(latexTemplate);
  console.info("[project-notes] LaTeX generation mode", {
    projectId,
    hasRequestedTemplate: Boolean(latexTemplateDocumentId),
    hasLoadedTemplate: Boolean(latexTemplate),
    templateInjectionMode,
    allowFallbackReplace: !templateInjectionMode,
    templateFilename: latexTemplate?.filename ?? null,
  });
  let latexSource = "";
  try {
    const generated = await completeText({
      model,
      apiKeys,
      maxTokens: 12_000,
      user: buildGenerationPrompt({
        projectName: (project?.name as string | undefined) ?? "Projet",
        cmNumber: (project?.cm_number as string | null | undefined) ?? null,
        title,
        template,
        latexTemplate,
        templateInjectionMode,
        prompt,
        sources,
      }),
    });
    if (templateInjectionMode && latexTemplate) {
      const fragment = contentFragmentFromLatex(generated);
      latexSource = injectGeneratedContentOrPreserveTemplate(latexTemplate.text, fragment);
    } else {
      latexSource = stripCodeFence(generated) || fallbackLatex(title, prompt, sources);
    }
  } catch {
    if (templateInjectionMode && latexTemplate) {
      latexSource = injectGeneratedContentOrPreserveTemplate(
        latexTemplate.text,
        `\\section*{Erreur de génération}\n${escapeLatex("Michelle n'a pas réussi à générer le contenu demandé. Le template a été conservé.")}`,
      );
    } else {
      latexSource = fallbackLatex(title, prompt, sources);
    }
  }

  const { data: created, error: createErr } = await db
    .from("project_notes")
    .insert({
      project_id: projectId,
      user_id: userId,
      title,
      template,
      prompt,
      source_document_ids: documentIds,
      typst_source: latexSource,
      model,
    })
    .select("*")
    .single();
  if (createErr || !created) {
    console.error("[project-notes] create db insert failed", { error: createErr?.message });
    return void res.status(500).json({ detail: createErr?.message ?? "Failed to create note" });
  }

  let compile_error: string | null = null;
  let note = created as ProjectNote;
  let texKey: string | null = null;
  let pdfKey: string | null = null;
  let finalLatexSource = latexSource;
  const fallbackSource = fallbackLatex(title, prompt, sources);
  try {
    const compiled = await compileLatexOrFallback({
      latexSource,
      fallbackSource,
      context: `create:${note.id}`,
      allowFallbackReplace: !templateInjectionMode,
    });
    finalLatexSource = compiled.latexSource;
    if (compiled.fallbackUsed && compiled.compileWarning) {
      console.warn("[project-notes] generated PDF with fallback LaTeX", {
        noteId: note.id,
        warning: compiled.compileWarning.slice(0, 1_000),
      });
    } else if (compiled.compileWarning) {
      console.warn("[project-notes] generated PDF with LaTeX compatibility normalization", {
        noteId: note.id,
        warning: compiled.compileWarning.slice(0, 1_000),
      });
    }
    texKey = await saveLatexSource({
      userId,
      projectId,
      noteId: note.id,
      title,
      latexSource: finalLatexSource,
    });
    pdfKey = await savePdf({
      userId,
      projectId,
      noteId: note.id,
      pdf: compiled.pdf,
    });
  } catch (error) {
    compile_error = error instanceof Error ? error.message : String(error);
    try {
      texKey = await saveLatexSource({
        userId,
        projectId,
        noteId: note.id,
        title,
        latexSource,
      });
    } catch (saveError) {
      console.error("[project-notes] failed to save LaTeX source after compile failure", {
        noteId: note.id,
        error: saveError instanceof Error ? saveError.message : String(saveError),
      });
    }
  }

  if (texKey || pdfKey) {
    const { data: updated, error: updateErr } = await db
      .from("project_notes")
      .update({
        ...(texKey ? { typ_storage_path: texKey } : {}),
        ...(pdfKey ? { pdf_storage_path: pdfKey } : {}),
        ...(finalLatexSource !== latexSource ? { typst_source: finalLatexSource } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", note.id)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (updateErr || !updated) {
      compile_error = updateErr?.message ?? "Failed to save note output";
    } else {
      note = updated as ProjectNote;
    }
  }

  res.status(201).json({ note: await withUrls(note), compile_error });
  console.info("[project-notes] create done", {
    noteId: note.id,
    hasPdfPath: Boolean(note.pdf_storage_path),
    hasTexPath: Boolean(note.typ_storage_path),
    compileError: compile_error,
  });
});

projectNotesRouter.patch("/:noteId", requireAuth, async (req, res) => {
  console.info("[project-notes] update hit", {
    projectId: req.params.projectId,
    noteId: req.params.noteId,
    hasLatexSource: typeof req.body?.latex_source === "string",
    hasLegacySource: typeof req.body?.typst_source === "string",
  });
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, noteId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });

  const existing = await loadNote(db, projectId, noteId);
  if (!existing) return void res.status(404).json({ detail: "Note not found" });
  if (existing.user_id !== userId) return void res.status(403).json({ detail: "Only the note owner can update it" });

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof req.body?.title === "string") updates.title = cleanTitle(req.body.title);
  if (typeof req.body?.latex_source === "string") {
    updates.typst_source = req.body.latex_source;
  } else if (typeof req.body?.typst_source === "string") {
    updates.typst_source = req.body.typst_source;
  }

  let compile_error: string | null = null;
  if (typeof updates.typst_source === "string") {
    let texKey: string | null = null;
    let pdfKey: string | null = null;
    try {
      const title = (updates.title as string | undefined) ?? existing.title;
      const fallbackSource = fallbackLatex(title, existing.prompt ?? "", []);
      const compiled = await compileLatexOrFallback({
        latexSource: updates.typst_source,
        fallbackSource,
        context: `update:${noteId}`,
        allowFallbackReplace: false,
      });
      if (compiled.latexSource !== updates.typst_source) {
        updates.typst_source = compiled.latexSource;
      }
      if (compiled.fallbackUsed && compiled.compileWarning) {
        console.warn("[project-notes] updated PDF with fallback LaTeX", {
          noteId,
          warning: compiled.compileWarning.slice(0, 1_000),
        });
      } else if (compiled.compileWarning) {
        console.warn("[project-notes] updated PDF with LaTeX compatibility normalization", {
          noteId,
          warning: compiled.compileWarning.slice(0, 1_000),
        });
      }
      const nextLatexSource = updates.typst_source as string;
      texKey = await saveLatexSource({
        userId,
        projectId,
        noteId,
        title,
        latexSource: nextLatexSource,
      });
      pdfKey = await savePdf({
        userId,
        projectId,
        noteId,
        pdf: compiled.pdf,
      });
    } catch (error) {
      compile_error = error instanceof Error ? error.message : String(error);
    }
    if (texKey) updates.typ_storage_path = texKey;
    if (pdfKey) updates.pdf_storage_path = pdfKey;
  }

  const { data, error } = await db
    .from("project_notes")
    .update(updates)
    .eq("id", noteId)
    .eq("user_id", userId)
    .select("*")
    .single();
  if (error || !data) return void res.status(500).json({ detail: error?.message ?? "Failed to update note" });
  res.json({ note: await withUrls(data as ProjectNote), compile_error });
});

projectNotesRouter.delete("/:noteId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, noteId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });

  const existing = await loadNote(db, projectId, noteId);
  if (!existing) return void res.status(404).json({ detail: "Note not found" });
  if (existing.user_id !== userId) return void res.status(403).json({ detail: "Only the note owner can delete it" });

  const { error } = await db
    .from("project_notes")
    .delete()
    .eq("id", noteId)
    .eq("user_id", userId);
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(204).send();
});

