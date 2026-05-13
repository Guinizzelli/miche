import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { createServerSupabase } from "../lib/supabase";
import { singleFileUpload } from "../lib/upload";
import {
  automationOutputKey,
  automationTemplateKey,
  downloadFile,
  uploadFile,
} from "../lib/storage";
import { analyzeTemplateDocx, renderTemplateDocx, type AutomationVariable } from "../lib/templateEngine";
import { buildDownloadUrl } from "../lib/downloadTokens";
import { docxToPdf, convertedPdfKey } from "../lib/convert";

export const automationsRouter = Router();

type AutomationConfig = {
  template_storage_path: string;
  template_filename: string;
  variables: AutomationVariable[];
  conditions?: string[];
};

function asAutomationConfig(value: unknown): AutomationConfig | null {
  if (!value || typeof value !== "object") return null;
  const config = value as Partial<AutomationConfig>;
  if (!config.template_storage_path || !config.template_filename) return null;
  return {
    template_storage_path: config.template_storage_path,
    template_filename: config.template_filename,
    variables: Array.isArray(config.variables) ? config.variables : [],
    conditions: Array.isArray(config.conditions) ? config.conditions : [],
  };
}

function sanitizeFilename(name: string): string {
  const cleaned = name.trim().replace(/[\\/:*?"<>|]+/g, "_");
  return cleaned.toLowerCase().endsWith(".docx") ? cleaned : `${cleaned || "contract"}.docx`;
}

automationsRouter.get("/", requireAuth, async (_req, res) => {
  const userId = res.locals.userId as string;
  const db = createServerSupabase();
  const { data, error } = await db
    .from("workflows")
    .select("*")
    .eq("user_id", userId)
    .eq("type", "automation")
    .eq("is_system", false)
    .order("created_at", { ascending: false });
  if (error) return void res.status(500).json({ detail: error.message });
  res.json(data ?? []);
});

automationsRouter.post(
  "/",
  requireAuth,
  singleFileUpload("file"),
  async (req, res) => {
    const userId = res.locals.userId as string;
    const file = req.file;
    const title =
      typeof req.body?.title === "string" && req.body.title.trim()
        ? req.body.title.trim()
        : file?.originalname?.replace(/\.[^.]+$/, "") || "Nouvelle automatisation";
    if (!file) return void res.status(400).json({ detail: "file is required" });
    if (!file.originalname.toLowerCase().endsWith(".docx")) {
      return void res.status(400).json({ detail: "Only .docx templates are supported." });
    }

    const db = createServerSupabase();
    const { data: created, error: createErr } = await db
      .from("workflows")
      .insert({
        user_id: userId,
        title,
        type: "automation",
        prompt_md: null,
        columns_config: null,
        flow_config: {},
        practice: null,
        is_system: false,
      })
      .select("*")
      .single();
    if (createErr || !created) {
      return void res.status(500).json({ detail: createErr?.message ?? "Failed to create automation." });
    }

    try {
      const analysis = await analyzeTemplateDocx(file.buffer);
      const key = automationTemplateKey(userId, created.id as string, file.originalname);
      await uploadFile(
        key,
        file.buffer.buffer.slice(file.buffer.byteOffset, file.buffer.byteOffset + file.buffer.byteLength) as ArrayBuffer,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      const flow_config: AutomationConfig = {
        template_storage_path: key,
        template_filename: file.originalname,
        variables: analysis.variables,
        conditions: analysis.conditions,
      };
      const { data: updated, error: updateErr } = await db
        .from("workflows")
        .update({ flow_config })
        .eq("id", created.id)
        .eq("user_id", userId)
        .select("*")
        .single();
      if (updateErr || !updated) throw new Error(updateErr?.message ?? "Failed to save template.");
      res.status(201).json(updated);
    } catch (error) {
      await db.from("workflows").delete().eq("id", created.id).eq("user_id", userId);
      res.status(500).json({ detail: `Template processing failed: ${String(error)}` });
    }
  },
);

automationsRouter.patch("/:automationId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { automationId } = req.params;
  const updates: Record<string, unknown> = {};
  if (typeof req.body?.title === "string") updates.title = req.body.title.trim();
  if (Array.isArray(req.body?.variables)) {
    const db = createServerSupabase();
    const { data: existing } = await db
      .from("workflows")
      .select("flow_config")
      .eq("id", automationId)
      .eq("user_id", userId)
      .eq("type", "automation")
      .single();
    const current = asAutomationConfig(existing?.flow_config);
    if (!current) return void res.status(404).json({ detail: "Automation not found" });
    updates.flow_config = { ...current, variables: req.body.variables };
  }
  const db = createServerSupabase();
  const { data, error } = await db
    .from("workflows")
    .update(updates)
    .eq("id", automationId)
    .eq("user_id", userId)
    .eq("type", "automation")
    .select("*")
    .single();
  if (error || !data) return void res.status(404).json({ detail: "Automation not found" });
  res.json(data);
});

automationsRouter.post("/:automationId/reanalyze", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { automationId } = req.params;
  const db = createServerSupabase();
  const { data: automation } = await db
    .from("workflows")
    .select("flow_config")
    .eq("id", automationId)
    .eq("user_id", userId)
    .eq("type", "automation")
    .single();
  const config = asAutomationConfig(automation?.flow_config);
  if (!config) return void res.status(404).json({ detail: "Automation not found" });

  const templateBytes = await downloadFile(config.template_storage_path);
  if (!templateBytes) return void res.status(404).json({ detail: "Template file not found" });

  const analysis = await analyzeTemplateDocx(Buffer.from(templateBytes));
  const { data, error } = await db
    .from("workflows")
    .update({
      flow_config: {
        ...config,
        variables: analysis.variables,
        conditions: analysis.conditions,
      },
    })
    .eq("id", automationId)
    .eq("user_id", userId)
    .eq("type", "automation")
    .select("*")
    .single();
  if (error || !data) return void res.status(500).json({ detail: error?.message ?? "Reanalysis failed" });
  res.json(data);
});

automationsRouter.delete("/:automationId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { automationId } = req.params;
  const db = createServerSupabase();
  await db.from("workflows").delete().eq("id", automationId).eq("user_id", userId).eq("type", "automation");
  res.status(204).send();
});

automationsRouter.post("/:automationId/generate", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { automationId } = req.params;
  const values = req.body?.values && typeof req.body.values === "object" ? req.body.values : {};
  const outputName = sanitizeFilename(
    typeof req.body?.filename === "string" && req.body.filename.trim()
      ? req.body.filename.trim()
      : "contrat-genere.docx",
  );
  const db = createServerSupabase();
  const { data: automation } = await db
    .from("workflows")
    .select("*")
    .eq("id", automationId)
    .eq("user_id", userId)
    .eq("type", "automation")
    .single();
  const config = asAutomationConfig(automation?.flow_config);
  if (!automation || !config) return void res.status(404).json({ detail: "Automation not found" });

  const templateBytes = await downloadFile(config.template_storage_path);
  if (!templateBytes) return void res.status(404).json({ detail: "Template file not found" });

  const rendered = await renderTemplateDocx(Buffer.from(templateBytes), values as Record<string, unknown>);

  const { data: doc, error: docErr } = await db
    .from("documents")
    .insert({
      user_id: userId,
      project_id: null,
      filename: outputName,
      file_type: "docx",
      size_bytes: rendered.byteLength,
      status: "ready",
    })
    .select("*")
    .single();
  if (docErr || !doc) return void res.status(500).json({ detail: "Failed to create output document." });

  const key = automationOutputKey(userId, doc.id as string, outputName);
  await uploadFile(
    key,
    rendered.buffer.slice(rendered.byteOffset, rendered.byteOffset + rendered.byteLength) as ArrayBuffer,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );

  let pdfStoragePath: string | null = null;
  try {
    const pdf = await docxToPdf(rendered);
    const pdfKey = convertedPdfKey(userId, doc.id as string);
    await uploadFile(
      pdfKey,
      pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer,
      "application/pdf",
    );
    pdfStoragePath = pdfKey;
  } catch (error) {
    console.error("[automations/generate] DOCX to PDF failed", error);
  }

  const { data: version, error: versionErr } = await db
    .from("document_versions")
    .insert({
      document_id: doc.id,
      storage_path: key,
      pdf_storage_path: pdfStoragePath,
      source: "generated",
      version_number: 1,
      display_name: outputName,
    })
    .select("id, version_number")
    .single();
  if (versionErr || !version) return void res.status(500).json({ detail: "Failed to save output version." });

  await db.from("documents").update({ current_version_id: version.id }).eq("id", doc.id);

  res.status(201).json({
    document_id: doc.id,
    version_id: version.id,
    version_number: version.version_number,
    filename: outputName,
    download_url: buildDownloadUrl(key, outputName),
  });
});
