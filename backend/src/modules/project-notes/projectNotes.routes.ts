import { Buffer } from "node:buffer";
import { Router } from "express";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { requireAuth } from "../../middleware/auth";
import { can, checkProjectAccess } from "../../lib/access";
import { createServerSupabase } from "../../lib/supabase";
import {
  buildContentDisposition,
  downloadFile,
  deleteFile,
  getSignedUrl,
  uploadFile,
} from "../../lib/storage";
import { loadActiveVersion } from "../../lib/documentVersions";
import { extractDocxBodyText } from "../../lib/docxTrackedChanges";
import { extractPdfText } from "../../lib/pdfText";
import { completeText, resolveModel } from "../../lib/llm";
import { getEffectiveApiKeys } from "../../lib/providerCredentials";
import { parseProjectNoteTemplate, PROJECT_NOTE_TEMPLATE_LABELS, type NoteTemplate } from "./projectNotes.service";

export const projectNotesRouter = Router({ mergeParams: true });
projectNotesRouter.use(requireAuth);

const DEFAULT_NOTE_MODEL = "gpt-6-luna";

function projectNotePdfKey(userId: string, projectId: string, noteId: string) {
  return `project-notes/${userId}/${projectId}/${noteId}.pdf`;
}

function projectNoteTypstKey(userId: string, projectId: string, noteId: string) {
  return `project-notes/${userId}/${projectId}/${noteId}.typ`;
}

type Db = ReturnType<typeof createServerSupabase>;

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

type SourceContext = {
  id: string;
  filename: string;
  text: string;
};

type TypstTemplateContext = {
  id: string;
  filename: string;
  text: string;
};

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

function typstFilename(title: string): string {
  const safe = title.trim().replace(/[\\/:*?"<>|]+/g, "_") || "note";
  return safe.toLowerCase().endsWith(".typ") ? safe : `${safe}.typ`;
}

function pdfFilename(title: string): string {
  const safe = title.trim().replace(/[\\/:*?"<>|]+/g, "_") || "note";
  return safe.toLowerCase().endsWith(".pdf") ? safe : `${safe}.pdf`;
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:typst|typ)?\s*([\s\S]*?)\s*```$/i);
  return (match ? match[1] : trimmed).trim();
}

function escapeTypst(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function typstText(value: string): string {
  return `#block[#text("${escapeTypst(value)}")]`;
}

function fallbackTypst(title: string, prompt: string, sources: SourceContext[]): string {
  const sourceItems = sources.length
    ? sources.map((source) => `- ${source.filename}`).join("\n")
    : "- Aucune source documentaire sélectionnée";

  return `#set page(margin: 2.2cm)
#set text(font: "New Computer Modern", size: 11pt, lang: "fr")
#set par(justify: true, leading: 0.65em)

= ${title}

#text(size: 9pt, fill: gray)[${PROJECT_NOTE_TEMPLATE_LABELS.legal_memo}]

== Objet

${prompt || "Note générée sans consigne détaillée."}

== Synthèse

À compléter.

== Analyse

À compléter.

== Sources

${sourceItems}
`;
}

function typstFragmentFromModel(text: string): string {
  const stripped = stripCodeFence(text);
  return stripped
    .replace(/^#set\s+page\([^\n]*\)\s*/gim, "")
    .replace(/^#set\s+text\([^\n]*\)\s*/gim, "")
    .replace(/^#set\s+par\([^\n]*\)\s*/gim, "")
    .trim();
}

function insertGeneratedContentIntoTemplate(template: string, content: string): string {
  const markers = [
    "{{MICHELLE_CONTENT}}",
    "{{michelle_content}}",
    "// MICHELLE_CONTENT",
    "/// MICHELLE_CONTENT",
    "#MichelleContent",
    "#michelle_content",
  ];
  for (const marker of markers) {
    if (template.includes(marker)) {
      return template.replace(marker, content);
    }
  }
  return `${template.trimEnd()}\n\n${content}\n`;
}

function compileTypst(source: string): Buffer {
  try {
    const compiler = NodeCompiler.create();
    return compiler.pdf({ mainFileContent: source });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Compilation Typst impossible. Détails: ${message}`);
  }
}

async function saveTypstSource(args: {
  userId: string;
  projectId: string;
  noteId: string;
  source: string;
}) {
  const typKey = projectNoteTypstKey(args.userId, args.projectId, args.noteId);
  const typBuffer = Buffer.from(args.source, "utf8");
  await uploadFile(
    typKey,
    typBuffer.buffer.slice(typBuffer.byteOffset, typBuffer.byteOffset + typBuffer.byteLength) as ArrayBuffer,
    "text/x-typst; charset=utf-8",
  );
  return typKey;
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
  return pdfKey;
}

async function withUrls(note: ProjectNote) {
  const [pdf_url, pdf_download_url, typ_url] = await Promise.all([
    note.pdf_storage_path
      ? Promise.resolve(`/api/projects/${note.project_id}/notes/${note.id}/pdf`)
      : Promise.resolve(null),
    note.pdf_storage_path
      ? getSignedUrl(note.pdf_storage_path, 3600, pdfFilename(note.title))
      : Promise.resolve(null),
    note.typ_storage_path
      ? getSignedUrl(note.typ_storage_path, 3600, typstFilename(note.title))
      : Promise.resolve(null),
  ]);
  return {
    ...note,
    typ_url,
    pdf_url,
    pdf_download_url,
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

async function loadSourceContexts(
  db: Db,
  projectId: string,
  ids: string[],
): Promise<SourceContext[]> {
  if (!ids.length) return [];
  const { data, error } = await db
    .from("documents")
    .select("id, filename, file_type, project_id")
    .in("id", ids)
    .eq("project_id", projectId);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Array<{
    id: string;
    filename: string;
    file_type: string;
    project_id: string | null;
  }>;

  const contexts: SourceContext[] = [];
  for (const row of rows) {
    const active = await loadActiveVersion(row.id, db);
    if (!active?.storage_path) {
      contexts.push({ id: row.id, filename: row.filename, text: "" });
      continue;
    }
    const raw = await downloadFile(active.storage_path);
    if (!raw) {
      contexts.push({ id: row.id, filename: row.filename, text: "" });
      continue;
    }
    const buffer = Buffer.from(raw);
    let text = "";
    if (row.file_type === "pdf") {
      text = await extractPdfText(raw);
    } else if (row.file_type === "docx") {
      text = await extractDocxBodyText(buffer);
    } else if (row.file_type === "typ") {
      text = buffer.toString("utf8");
    }
    contexts.push({
      id: row.id,
      filename: row.filename,
      text: text.slice(0, 40_000),
    });
  }
  return contexts;
}

async function loadTypstTemplateContext(
  db: Db,
  projectId: string,
  id: string | null,
): Promise<TypstTemplateContext | null> {
  if (!id) return null;
  const { data: doc, error } = await db
    .from("documents")
    .select("id, filename, file_type, project_id, status")
    .eq("id", id)
    .eq("project_id", projectId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const typedDoc = doc as {
    id: string;
    filename: string;
    file_type: string;
    status: string;
  } | null;
  if (!typedDoc || typedDoc.status !== "ready" || typedDoc.file_type !== "typ") {
    throw new Error("Le template Typst doit être un document .typ prêt dans ce projet.");
  }
  const active = await loadActiveVersion(typedDoc.id, db);
  if (!active?.storage_path) {
    throw new Error("Le template Typst n'a pas de version active lisible.");
  }
  const raw = await downloadFile(active.storage_path);
  if (!raw) {
    throw new Error("Impossible de lire le template Typst.");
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
  typstTemplate: TypstTemplateContext | null;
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

  return `Tu génères une note juridique en Typst pour l'application Michelle.

${args.templateInjectionMode
  ? `Mode template strict ACTIVÉ.
Retourne UNIQUEMENT le contenu Typst à injecter dans le template. Aucun #set page, aucun #set text, aucun markdown, aucune explication.
Le backend injectera ce contenu dans le template sans modifier le reste. Ne recopie pas les dates, titres, headers, footers, styles ou textes statiques du template.`
  : `Retourne UNIQUEMENT un fichier Typst complet et valide. Aucun markdown, aucune clôture de bloc, aucune explication.`}

${args.typstTemplate
  ? `Template Typst fourni: ${args.typstTemplate.filename}
Règles impératives:
- Conserve littéralement toute date présente dans le template.
- Conserve les titres, métadonnées, auteurs, en-têtes, pieds de page, styles, marges et espacements.
- Si le template contient {{MICHELLE_CONTENT}}, // MICHELLE_CONTENT ou #MichelleContent, c'est le seul emplacement autorisé pour le contenu généré.

SOURCE DU TEMPLATE TYPST:
${args.typstTemplate.text}`
  : "Aucun template Typst personnalisé fourni."}

Contraintes Typst:
- Si aucun template Typst n'est fourni, commence par #set page(margin: 2.2cm), #set text(size: 11pt, lang: "fr") et #set par(justify: true).
- Utilise =, == et === pour les sections.
- N'utilise pas d'image externe.
- Ajoute une section finale "Sources" avec cette liste exacte:
${sourcesList}
- Ne fabrique pas de faits depuis les documents. Si une information manque, indique sobrement qu'elle n'apparaît pas dans les sources.

Projet: ${args.projectName}${args.cmNumber ? ` (#${args.cmNumber})` : ""}
Titre demandé: ${args.title}
Type de note: ${PROJECT_NOTE_TEMPLATE_LABELS[args.template]}
Consigne utilisateur:
${args.prompt || "(Aucune consigne spécifique.)"}

Sources documentaires:
${sourceBlocks || "(Aucune source documentaire sélectionnée.)"}`;
}

projectNotesRouter.get("/", requireAuth, async (req, res) => {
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
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });
  if (!can(access.projectRole, "content.edit")) {
    return void res.status(403).json({ detail: "You cannot create notes in this project." });
  }

  const title = cleanTitle(req.body?.title);
  const prompt = cleanPrompt(req.body?.prompt);
  const template = parseProjectNoteTemplate(req.body?.template);
  const typstTemplateDocumentId = parseOptionalDocumentId(req.body?.typst_template_document_id);
  const documentIds = parseDocumentIds(req.body?.source_document_ids).filter(
    (id) => id !== typstTemplateDocumentId,
  );
  const model = resolveModel(
    typeof req.body?.model === "string" ? req.body.model : undefined,
    DEFAULT_NOTE_MODEL,
  );

  let typstTemplate: TypstTemplateContext | null = null;
  let sources: SourceContext[] = [];
  let apiKeys: Awaited<ReturnType<typeof getEffectiveApiKeys>>;
  let project: { name?: string; cm_number?: string | null } | null = null;
  try {
    const [projectResult, loadedTemplate, loadedSources, loadedApiKeys] = await Promise.all([
      db.from("projects").select("name, cm_number").eq("id", projectId).single(),
      loadTypstTemplateContext(db, projectId, typstTemplateDocumentId),
      loadSourceContexts(db, projectId, documentIds),
      getEffectiveApiKeys(userId, access.project.org_id, db),
    ]);
    project = projectResult.data as { name?: string; cm_number?: string | null } | null;
    typstTemplate = loadedTemplate;
    sources = loadedSources;
    apiKeys = loadedApiKeys;
  } catch (error) {
    return void res.status(400).json({
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const templateInjectionMode = Boolean(typstTemplate);
  let typstSource = "";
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
        typstTemplate,
        templateInjectionMode,
        prompt,
        sources,
      }),
    });
    if (templateInjectionMode && typstTemplate) {
      typstSource = insertGeneratedContentIntoTemplate(
        typstTemplate.text,
        typstFragmentFromModel(generated),
      );
    } else {
      typstSource = stripCodeFence(generated) || fallbackTypst(title, prompt, sources);
    }
  } catch {
    typstSource = typstTemplate
      ? insertGeneratedContentIntoTemplate(
          typstTemplate.text,
          `= Erreur de génération\n\n${typstText("Michelle n'a pas réussi à générer le contenu demandé. Le template a été conservé.")}`,
        )
      : fallbackTypst(title, prompt, sources);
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
      typst_source: typstSource,
      model,
    })
    .select("*")
    .single();
  if (createErr || !created) {
    return void res.status(500).json({ detail: createErr?.message ?? "Failed to create note" });
  }

  let compile_error: string | null = null;
  let note = created as ProjectNote;
  let typKey: string | null = null;
  let pdfKey: string | null = null;
  try {
    const pdf = compileTypst(typstSource);
    typKey = await saveTypstSource({ userId, projectId, noteId: note.id, source: typstSource });
    pdfKey = await savePdf({ userId, projectId, noteId: note.id, pdf });
  } catch (error) {
    compile_error = error instanceof Error ? error.message : String(error);
    try {
      typKey = await saveTypstSource({ userId, projectId, noteId: note.id, source: typstSource });
    } catch {
      // Keep the original compile error visible to the user.
    }
  }

  if (typKey || pdfKey) {
    const { data: updated, error: updateErr } = await db
      .from("project_notes")
      .update({
        ...(typKey ? { typ_storage_path: typKey } : {}),
        ...(pdfKey ? { pdf_storage_path: pdfKey } : {}),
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
});

projectNotesRouter.patch("/:noteId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, noteId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });
  if (!can(access.projectRole, "content.edit")) {
    return void res.status(403).json({ detail: "You cannot edit notes in this project." });
  }
  const existing = await loadNote(db, projectId, noteId);
  if (!existing || existing.user_id !== userId) {
    return void res.status(404).json({ detail: "Note not found" });
  }

  const updates: Partial<ProjectNote> = {};
  if (typeof req.body?.title === "string") updates.title = cleanTitle(req.body.title);
  if (typeof req.body?.typst_source === "string") updates.typst_source = req.body.typst_source;

  let compile_error: string | null = null;
  if (typeof updates.typst_source === "string") {
    try {
      const title = (updates.title as string | undefined) ?? existing.title;
      const pdf = compileTypst(updates.typst_source);
      const typKey = await saveTypstSource({
        userId,
        projectId,
        noteId,
        source: updates.typst_source,
      });
      const pdfKey = await savePdf({ userId, projectId, noteId, pdf });
      updates.typ_storage_path = typKey;
      updates.pdf_storage_path = pdfKey;
      updates.title = title;
    } catch (error) {
      compile_error = error instanceof Error ? error.message : String(error);
    }
  }

  const { data, error } = await db
    .from("project_notes")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("id", noteId)
    .eq("user_id", userId)
    .select("*")
    .single();
  if (error || !data) {
    return void res.status(500).json({ detail: error?.message ?? "Failed to update note" });
  }
  res.json({ note: await withUrls(data as ProjectNote), compile_error });
});

projectNotesRouter.get("/:noteId/pdf", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, noteId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });

  const note = await loadNote(db, projectId, noteId);
  if (!note || note.user_id !== userId || !note.pdf_storage_path) {
    return void res.status(404).json({ detail: "PDF not found" });
  }

  const raw = await downloadFile(note.pdf_storage_path);
  if (!raw) return void res.status(404).json({ detail: "PDF not found" });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    buildContentDisposition("inline", pdfFilename(note.title)),
  );
  res.setHeader("Cache-Control", "no-store");
  res.send(Buffer.from(raw));
});

projectNotesRouter.delete("/:noteId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, noteId } = req.params;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found" });
  if (!can(access.projectRole, "content.edit")) {
    return void res.status(403).json({ detail: "You cannot delete notes in this project." });
  }

  const note = await loadNote(db, projectId, noteId);
  if (!note || note.user_id !== userId) {
    return void res.status(404).json({ detail: "Note not found" });
  }

  const { error } = await db
    .from("project_notes")
    .delete()
    .eq("id", noteId)
    .eq("project_id", projectId)
    .eq("user_id", userId);
  if (error) return void res.status(500).json({ detail: error.message });
  await Promise.all(
    [note.pdf_storage_path, note.typ_storage_path]
      .filter((key): key is string => typeof key === "string" && key.length > 0)
      .map((key) => deleteFile(key).catch(() => undefined)),
  );
  res.status(204).end();
});
