import { Router } from "express";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { createServerSupabase, type Db } from "../../lib/supabase";
import { checkProjectAccess, checkWorkflowAccess } from "../../lib/access";
import { getEffectiveApiKeys } from "../../lib/providerCredentials";
import { runFlowWithPipelex } from "../../lib/pipelexCanvas";
import { hasApiKeyForModel } from "../../lib/modelSelection";
import { resolveModel } from "../../lib/llm";
import { loadHtmlTemplateDocument, renderHtmlTemplateForProject } from "../../lib/htmlTemplates";
import { extractDocxBodyText } from "../../lib/docxTrackedChanges";
import { extractPdfText } from "../../lib/pdfText";
import { createGeneratedDocument, loadCurrentVersionBytes } from "../documents/documents.service";
import { parseFlowConfig } from "./canvas.routes";
import { createCanvasWorkflowDocx } from "./docxGeneration";
import { loadDocxAnalysisTemplate } from "./docxAnalysisTemplates";
import { runStandardCanvasFlow } from "./standardCanvasRunner";

type RunRecord = {
  id: string;
  workflow_id: string;
  user_id: string;
  project_id: string | null;
  model: string;
  status: "draft" | "running" | "completed" | "failed";
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

const runsRouter = Router();

async function loadRun(db: Db, runId: string, userId: string): Promise<RunRecord | null> {
  const { data, error } = await db.from("workflow_runs").select("*").eq("id", runId).eq("user_id", userId).maybeSingle();
  return error || !data ? null : data as RunRecord;
}

async function loadCanvas(db: Db, workflowId: string, userId: string, email?: string) {
  const { data: workflow } = await db.from("workflows").select("id, user_id, org_id, type, title, flow_config").eq("id", workflowId).maybeSingle();
  if (!workflow || workflow.type !== "flow") return null;
  const access = await checkWorkflowAccess(workflowId, userId, email, db);
  return access.ok ? workflow as Record<string, unknown> : null;
}

function workflowUsesDocuments(flow: { steps: Array<{ type: string }> }): boolean {
  return flow.steps.some((step) => step.type === "documents");
}

function asArrayBuffer(bytes: Buffer): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function readDocumentText(db: Db, document: { id: string; filename: string; file_type: string | null }): Promise<string> {
  const current = await loadCurrentVersionBytes(document.id, db);
  if (!current) throw new Error(`Could not read ${document.filename}.`);
  const bytes = current.bytes;
  const type = (document.file_type ?? "").toLowerCase();
  let text = "";
  if (type === "pdf" || bytes.subarray(0, 5).toString("utf8") === "%PDF-") {
    text = await extractPdfText(asArrayBuffer(bytes));
  } else if (["txt", "text", "md", "markdown", "tex", "typ"].includes(type)) {
    text = bytes.toString("utf8");
  } else if (type === "docx" || type === "doc") {
    text = await extractDocxBodyText(bytes);
  } else {
    throw new Error(`Unsupported document type for Canvas: ${type || document.filename}.`);
  }
  if (!text.trim()) throw new Error(`No readable text was extracted from ${document.filename}.`);
  return `--- ${document.filename} ---\n\n${text}`;
}

function parseFinalJson(raw: string): Record<string, unknown> {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const value = JSON.parse(text) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Canvas final output must be a JSON object to render the HTML template.");
  return value as Record<string, unknown>;
}

runsRouter.get("/workflows/:workflowId/runs", requireAuth, asyncRoute(async (req, res) => {
  const db = createServerSupabase();
  const userId = res.locals.userId as string;
  const canvas = await loadCanvas(db, req.params.workflowId, userId, res.locals.userEmail as string | undefined);
  if (!canvas) return void res.status(404).json({ detail: "Canvas not found." });
  const { data, error } = await db.from("workflow_runs").select("*").eq("workflow_id", req.params.workflowId).eq("user_id", userId).order("created_at", { ascending: false }).limit(100);
  if (error) return void res.status(500).json({ detail: "Failed to load Canvas runs." });
  res.json(data ?? []);
}));

runsRouter.post("/workflows/:workflowId/runs", requireAuth, asyncRoute(async (req, res) => {
  const db = createServerSupabase();
  const userId = res.locals.userId as string;
  const email = res.locals.userEmail as string | undefined;
  const canvas = await loadCanvas(db, req.params.workflowId, userId, email);
  if (!canvas) return void res.status(404).json({ detail: "Canvas not found." });
  const flow = parseFlowConfig(canvas.flow_config);
  if (!flow) return void res.status(409).json({ detail: "Canvas flow configuration is missing or invalid." });
  const rawDocs = Array.isArray(req.body?.document_ids) ? req.body.document_ids : [];
  const documentIds = [...new Set(rawDocs.filter((id: unknown): id is string => typeof id === "string" && !!id.trim()).map((id: string) => id.trim()))];
  if (documentIds.length > 50) return void res.status(400).json({ detail: "Select no more than 50 documents." });
  const projectId = typeof req.body?.project_id === "string" && req.body.project_id.trim() ? req.body.project_id.trim() : null;
  if (workflowUsesDocuments(flow) && (!projectId || !documentIds.length)) return void res.status(400).json({ detail: "Choose a project and at least one document for this Canvas." });

  if (projectId) {
    const access = await checkProjectAccess(projectId, userId, email, db);
    if (!access.ok) return void res.status(404).json({ detail: "Project not found." });
  }
  if (documentIds.length) {
    if (!projectId) return void res.status(400).json({ detail: "project_id is required when documents are selected." });
    const { data: documents, error } = await db.from("documents").select("id, status, project_id").in("id", documentIds).eq("project_id", projectId);
    if (error || !documents || documents.length !== documentIds.length || documents.some((document: { status: string }) => document.status !== "ready")) {
      return void res.status(400).json({ detail: "One or more selected documents are unavailable or not ready." });
    }
  }
  const { data, error } = await db.from("workflow_runs").insert({
    workflow_id: req.params.workflowId,
    user_id: userId,
    project_id: projectId,
    model: "gpt-6.1-sol",
    status: "draft",
    inputs: { project_id: projectId, document_ids: documentIds },
    outputs: {},
  }).select("*").single();
  if (error || !data) return void res.status(500).json({ detail: "Failed to create Canvas run." });
  res.status(201).json(data);
}));

runsRouter.get("/runs/:runId", requireAuth, asyncRoute(async (req, res) => {
  const db = createServerSupabase();
  const userId = res.locals.userId as string;
  const run = await loadRun(db, req.params.runId, userId);
  if (!run) return void res.status(404).json({ detail: "Run not found." });
  if (!await loadCanvas(db, run.workflow_id, userId, res.locals.userEmail as string | undefined)) return void res.status(404).json({ detail: "Run not found." });
  res.json(run);
}));

runsRouter.patch("/runs/:runId/inputs", requireAuth, asyncRoute(async (req, res) => {
  const db = createServerSupabase();
  const userId = res.locals.userId as string;
  const run = await loadRun(db, req.params.runId, userId);
  if (!run) return void res.status(404).json({ detail: "Run not found." });
  if (run.status === "running") return void res.status(409).json({ detail: "This Canvas run is already running." });
  if (!await loadCanvas(db, run.workflow_id, userId, res.locals.userEmail as string | undefined)) return void res.status(404).json({ detail: "Run not found." });
  const updates: Record<string, unknown> = {};
  if (req.body?.project_id !== undefined) updates.project_id = req.body.project_id;
  if (req.body?.document_ids !== undefined) updates.document_ids = req.body.document_ids;
  for (const [key, value] of Object.entries(req.body ?? {})) {
    if (!new Set(["project_id", "document_ids"]).has(key) && /^[A-Za-z0-9_-]{1,64}$/.test(key) && typeof value === "string") updates[key] = value;
  }
  const nextInputs = { ...(run.inputs ?? {}), ...updates };
  const projectId = typeof nextInputs.project_id === "string" ? nextInputs.project_id : null;
  const rawIds = Array.isArray(nextInputs.document_ids) ? nextInputs.document_ids : [];
  const documentIds = [...new Set(rawIds.filter((id): id is string => typeof id === "string"))];
  if (documentIds.length > 50) return void res.status(400).json({ detail: "Select no more than 50 documents." });
  if (documentIds.length && !projectId) return void res.status(400).json({ detail: "project_id is required when documents are selected." });
  if (projectId) {
    const access = await checkProjectAccess(projectId, userId, res.locals.userEmail as string | undefined, db);
    if (!access.ok) return void res.status(404).json({ detail: "Project not found." });
  }
  if (documentIds.length && projectId) {
    const { data: docs } = await db.from("documents").select("id, status").in("id", documentIds).eq("project_id", projectId);
    if (!docs || docs.length !== documentIds.length || docs.some((doc: { status: string }) => doc.status !== "ready")) return void res.status(400).json({ detail: "One or more selected documents are unavailable." });
  }
  const { data, error } = await db.from("workflow_runs").update({ inputs: nextInputs, project_id: projectId, updated_at: new Date().toISOString() }).eq("id", run.id).eq("user_id", userId).select("*").single();
  if (error || !data) return void res.status(500).json({ detail: "Failed to update Canvas run." });
  res.json(data);
}));

runsRouter.post("/runs/:runId/execute", requireAuth, asyncRoute(async (req, res) => {
  const db = createServerSupabase();
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const run = await loadRun(db, req.params.runId, userId);
  if (!run) return void res.status(404).json({ detail: "Run not found." });
  if (run.status === "running") return void res.status(409).json({ detail: "This Canvas run is already running." });
  const workflow = await loadCanvas(db, run.workflow_id, userId, userEmail);
  if (!workflow) return void res.status(404).json({ detail: "Canvas not found." });
  const flow = parseFlowConfig(workflow.flow_config);
  if (!flow) return void res.status(409).json({ detail: "Canvas flow configuration is missing or invalid." });
  const pipelexDryRun = req.body?.pipelex_dry_run === true;
  const generateDocx = req.body?.generate_docx === true;
  const engine = req.body?.engine === "pipelex" ? "pipelex" : "mike";

  const inputs = run.inputs ?? {};
  const projectId = typeof inputs.project_id === "string" ? inputs.project_id : null;
  const ids = Array.isArray(inputs.document_ids) ? [...new Set(inputs.document_ids.filter((id): id is string => typeof id === "string"))] : [];
  const needsDocuments = workflowUsesDocuments(flow);
  if (needsDocuments && (!projectId || !ids.length)) return void res.status(400).json({ detail: "This Canvas requires a project and selected documents." });
  if (projectId) {
    const access = await checkProjectAccess(projectId, userId, userEmail, db);
    if (!access.ok) return void res.status(404).json({ detail: "Project not found." });
  }
  const documentText: string[] = [];
  if (needsDocuments) {
    const { data: docs, error } = await db.from("documents").select("id, filename, file_type, status, project_id").in("id", ids).eq("project_id", projectId!);
    if (error || !docs || docs.length !== ids.length || docs.some((document: { status: string }) => document.status !== "ready")) return void res.status(400).json({ detail: "One or more selected documents are unavailable or not ready." });
    for (const doc of docs as Array<{ id: string; filename: string; file_type: string | null }>) documentText.push(await readDocumentText(db, doc));
  }
  const apiKeys = await getEffectiveApiKeys(userId, typeof workflow.org_id === "string" ? workflow.org_id : null, db);
  const selectedModel = resolveModel(typeof req.body?.model === "string" ? req.body.model : run.model, "gpt-6.1-sol");
  const openaiApiKey = apiKeys.openai?.trim() || (pipelexDryRun ? "dummy-for-dry-run" : "");
  if (engine === "pipelex" && !openaiApiKey) return void res.status(400).json({ detail: "Configure an OpenAI API key in Mike settings before running this Pipelex Canvas." });
  if (engine === "mike" && !hasApiKeyForModel(selectedModel, apiKeys)) return void res.status(400).json({ detail: `Configure an API key compatible with ${selectedModel} in Mike settings.` });
  const { data: claimedRun, error: claimError } = await db.from("workflow_runs").update({ status: "running", model: engine === "pipelex" ? "pipelex" : selectedModel, updated_at: new Date().toISOString() }).eq("id", run.id).eq("user_id", userId).neq("status", "running").select("id").maybeSingle();
  if (claimError || !claimedRun) return void res.status(409).json({ detail: "This Canvas run has already started." });

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  const sendEvent = (event: Record<string, unknown>) => {
    if (!res.destroyed) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  sendEvent({ type: "thinking", isStreaming: true });
  try {
    const runVars: Record<string, string> = {};
    for (const [key, value] of Object.entries(inputs)) {
      if (/^[A-Za-z0-9_-]{1,64}$/.test(key) && typeof value === "string") runVars[key] = value;
    }
    runVars.documents = documentText.join("\n\n");
    if (engine === "mike") {
      const standard = await runStandardCanvasFlow({
        steps: flow.steps as Array<{ id: string; type: string; title?: string; next_step_id?: string; config?: Record<string, unknown> }>,
        inputs: runVars,
        selectedModel,
        apiKeys,
        onProgress: sendEvent,
      });
      const outputs: Record<string, unknown> = { ...standard.outputs, final: standard.finalText };
      if (generateDocx) {
        const docxTemplateId = typeof flow.docx_template_id === "string" ? flow.docx_template_id : "";
        const template = docxTemplateId ? await loadDocxAnalysisTemplate(db, userId, docxTemplateId) : null;
        if (docxTemplateId && !template) throw new Error("Le template DOCX configuré sur ce Canvas est introuvable.");
        const docx = await createCanvasWorkflowDocx({ db, userId, projectId, workflowTitle: String(workflow.title ?? "Canvas"), finalText: standard.finalText, template });
        outputs.docx = docx;
        sendEvent({ type: "doc_created", ...docx });
      }
      if (typeof flow.html_template_document_id === "string" && flow.html_template_document_id.trim()) {
        if (!projectId) throw new Error("HTML template rendering requires a project for this Canvas run.");
        const templateProjectId = typeof flow.html_template_project_id === "string" ? flow.html_template_project_id : projectId;
        const htmlTemplate = await loadHtmlTemplateDocument({ db, userId, userEmail, projectId: templateProjectId, documentId: flow.html_template_document_id });
        const renderedHtml = await renderHtmlTemplateForProject({
          db, userId, userEmail, projectId: templateProjectId,
          templateDocumentId: flow.html_template_document_id, data: parseFinalJson(standard.finalText),
          disabledZoneIds: Object.entries(flow.html_template_zone_mapping ?? {}).filter(([, item]) => item.disabled === true).map(([zoneId]) => zoneId),
          outputTitle: `${String(workflow.title ?? "Canvas")} - rendu HTML`,
        });
        const savedHtml = await createGeneratedDocument({ db, userId, projectId, title: renderedHtml.filename, extension: "html", contentType: "text/html; charset=utf-8", content: Buffer.from(renderedHtml.html, "utf8") });
        const htmlOutput = { ...renderedHtml, ...savedHtml };
        outputs.html = { ...htmlOutput, variables: htmlTemplate.variables };
        sendEvent({ type: "html_created", ...htmlOutput });
      }
      await db.from("workflow_runs").update({ status: "completed", outputs, updated_at: new Date().toISOString() }).eq("id", run.id).eq("user_id", userId);
      sendEvent({ type: "content", text: standard.finalText });
      sendEvent({ type: "final_output", text: standard.finalText });
      sendEvent({ type: "workflow_run_completed", run_id: run.id, engine: "mike" });
      if (!res.destroyed) res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    const result = await runFlowWithPipelex({
      flow: flow as unknown as Parameters<typeof runFlowWithPipelex>[0]["flow"],
      title: typeof workflow.title === "string" ? workflow.title : "Canvas",
      inputs: runVars,
      openaiApiKey,
      dryRun: pipelexDryRun,
      onProgress: (progress) => sendEvent({ type: "pipelex_status", ...progress }),
    });
    const outputs: Record<string, unknown> = { final: result.finalText, pipelex: { enabled: true, dry_run: pipelexDryRun, output_dir: result.outputDir, method_path: result.methodPath } };
    if (generateDocx) {
      const docxTemplateId = typeof flow.docx_template_id === "string" ? flow.docx_template_id : "";
      const template = docxTemplateId ? await loadDocxAnalysisTemplate(db, userId, docxTemplateId) : null;
      if (docxTemplateId && !template) throw new Error("Le template DOCX configuré sur ce Canvas est introuvable.");
      const docx = await createCanvasWorkflowDocx({ db, userId, projectId, workflowTitle: String(workflow.title ?? "Canvas"), finalText: result.finalText, template });
      outputs.docx = docx;
      sendEvent({ type: "doc_created", ...docx });
    }
    let htmlOutput: Record<string, unknown> | null = null;
    if (typeof flow.html_template_document_id === "string" && flow.html_template_document_id.trim()) {
      if (!projectId) throw new Error("HTML template rendering requires a project for this Canvas run.");
      const templateProjectId = typeof flow.html_template_project_id === "string" ? flow.html_template_project_id : projectId;
      const htmlTemplate = await loadHtmlTemplateDocument({ db, userId, userEmail, projectId: templateProjectId, documentId: flow.html_template_document_id });
      const rendered = await renderHtmlTemplateForProject({
        db, userId, userEmail, projectId: templateProjectId,
        templateDocumentId: flow.html_template_document_id, data: parseFinalJson(result.finalText),
        disabledZoneIds: Object.entries(flow.html_template_zone_mapping ?? {}).filter(([, item]) => item.disabled === true).map(([zoneId]) => zoneId),
        outputTitle: `${String(workflow.title ?? "Canvas")} - rendu HTML`,
      });
      const savedHtml = await createGeneratedDocument({ db, userId, projectId, title: rendered.filename, extension: "html", contentType: "text/html; charset=utf-8", content: Buffer.from(rendered.html, "utf8") });
      htmlOutput = { ...rendered, ...savedHtml, variables: htmlTemplate.variables };
      outputs.html = htmlOutput;
      sendEvent({ type: "html_created", ...htmlOutput });
    }
    await db.from("workflow_runs").update({ status: "completed", outputs, updated_at: new Date().toISOString() }).eq("id", run.id).eq("user_id", userId);
    sendEvent({ type: "content", text: result.finalText });
    sendEvent({ type: "final_output", text: result.finalText });
    sendEvent({ type: "workflow_run_completed", run_id: run.id, engine: "pipelex" });
    if (!res.destroyed) res.write("data: [DONE]\n\n");
    res.end();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Canvas execution failed.";
    await db.from("workflow_runs").update({ status: "failed", outputs: { ...(run.outputs ?? {}), error: detail }, updated_at: new Date().toISOString() }).eq("id", run.id).eq("user_id", userId);
    sendEvent({ type: "error", detail });
    if (!res.destroyed) { res.write("data: [DONE]\n\n"); res.end(); }
  }
}));

runsRouter.use(routerErrorHandler("[canvas-runs]"));
export { runsRouter as canvasRunsRouter };
