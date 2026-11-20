import { Router } from "express";
import crypto from "crypto";
import { requireAuth } from "../middleware/auth";
import { createServerSupabase } from "../lib/supabase";
import { checkProjectAccess } from "../lib/access";
import {
  DEFAULT_MAIN_MODEL,
  providerForModel,
  resolveModel,
  streamChatWithTools,
  type UserApiKeys,
} from "../lib/llm";
import {
  extractPdfText,
  loadCurrentVersionBytes,
} from "../lib/chatTools";
import { downloadFile } from "../lib/storage";
import { extractDocxBodyText } from "../lib/docxTrackedChanges";
import { renderGeneratedDocxWithSafeDocx, type GeneratedSection } from "../lib/docxGeneration";
import { buildDownloadUrl } from "../lib/downloadTokens";
import { executePipelexCanvasWorkflow } from "../lib/canvasWorkflowExecution";
import { generatedDocKey, uploadFile } from "../lib/storage";
import { getUserApiKeys } from "../lib/userSettings";
import { loadDocxAnalysisTemplate } from "../lib/docxAnalysisTemplates";
import { renderHtmlTemplateForProject, resolveHtmlTemplateProjectId, type GeneratedWorkflowHtml } from "../lib/htmlTemplates";

export const workflowRunsRouter = Router();

type Db = ReturnType<typeof createServerSupabase>;

// For Flow runs we inline document text into {{documents}}. Unlike chat,
// we are not offering tool calls like read_document/find_in_document.
// Using the full chat SYSTEM_PROMPT can cause some models to attempt tool
// calls and emit no plain output_text. Keep this prompt simple and
// self-contained.
const FLOW_SYSTEM_PROMPT =
  "You are Mike, an AI legal assistant. You will be given document text inline. " +
  "Answer the user's instructions directly using only the provided document text and the user's inputs. " +
  "Do not call any tools or functions. Respond with plain text/markdown only. " +
  "If the document text is missing or empty, say so and ask for a readable PDF/DOCX.";
const FLOW_DEFAULT_PROMPT_MODEL = "gpt-6.1-sol";

type FlowConfigV1 = {
  version: 1;
  steps: FlowStepV1[];
  pipelex_mthds?: string;
  docx_template_id?: string;
  html_template_document_id?: string;
  html_template_project_id?: string;
  html_template_zone_mapping?: Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;
};

type FlowStepV1 =
  | { id: string; type: "documents"; title?: string; next_step_id?: string; config?: Record<string, unknown> }
  | { id: string; type: "note"; title?: string; config?: { text?: string; shape?: "note" | "arrow"; angle?: number } & Record<string, unknown> }
  | {
      id: string;
      type: "selection";
      title?: string;
      next_step_id?: string;
      config?: {
        prompt?: string;
        choices?: string[];
        var?: string;
      };
    }
  | {
      id: string;
      type: "condition";
      title?: string;
      config?: {
        var?: string;
        equals?: string;
        if_true_step_id?: string;
        if_false_step_id?: string;
      };
    }
  | {
      id: string;
      type: "switch";
      title?: string;
      config?: {
        var?: string;
        cases?: { value?: string; step_id?: string }[];
        default_step_id?: string;
      };
    }
  | {
      id: string;
      type: "parallel";
      title?: string;
      next_step_id?: string;
      config?: {
        branch_step_ids?: string[];
      };
    }
  | {
      id: string;
      type: "prompt";
      title?: string;
      next_step_id?: string;
      config?: {
        prompt_md?: string;
        output_var?: string;
        model?: string;
      };
    }
  | {
      id: string;
      type: "response";
      title?: string;
      next_step_id?: string;
      config?: {
        source_var?: string;
      };
    };

type WorkflowRunRecord = {
  id: string;
  workflow_id: string;
  user_id: string;
  project_id: string | null;
  model: string;
  status: "draft" | "running" | "completed" | "failed";
  inputs: Record<string, unknown> | null;
  outputs: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

type GeneratedWorkflowDocx = {
  filename: string;
  download_url: string;
  document_id: string;
  version_id: string;
  version_number: number;
};

function parseStrictJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    /* handled below */
  }
  throw new Error("Canvas HTML template expected a valid JSON final output, but the workflow returned free text.");
}

function isFlowConfigV1(value: unknown): value is FlowConfigV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (v.version !== 1) return false;
  if (!Array.isArray(v.steps)) return false;
  return true;
}

function flowUsesDocuments(flow: FlowConfigV1): boolean {
  return flow.steps.some((s) => s.type === "documents");
}

function normalizeVarName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Allow simple human-friendly names: letters, numbers, underscore, dash.
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) return null;
  return trimmed;
}

function substituteTemplate(
  template: string,
  vars: Record<string, string>,
): string {
  return template.replace(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g, (_m, name) => {
    const key = String(name);
    return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : "";
  });
}

function nextStepIdLinear(steps: FlowStepV1[], currentId: string): string | null {
  const index = steps.findIndex((s) => s.id === currentId);
  if (index < 0) return null;
  return steps.slice(index + 1).find((s) => s.type !== "note")?.id ?? null;
}

function apiKeyForModel(model: string, apiKeys: UserApiKeys): string | null {
  const provider = providerForModel(model);
  if (provider === "claude") return apiKeys.claude?.trim() || null;
  if (provider === "gemini") return apiKeys.gemini?.trim() || null;
  if (provider === "openai") return apiKeys.openai?.trim() || null;
  if (provider === "minimax") return apiKeys.minimax?.trim() || null;
  return apiKeys.deepseek?.trim() || null;
}

function providerLabelForModel(model: string): string {
  const provider = providerForModel(model);
  if (provider === "claude") return "Anthropic (Claude)";
  if (provider === "gemini") return "Google (Gemini)";
  if (provider === "openai") return "OpenAI";
  if (provider === "minimax") return "MiniMax";
  return "DeepSeek";
}

async function loadWorkflowOr404(
  workflowId: string,
  userId: string,
  userEmail: string | null | undefined,
  db: Db,
) {
  // Only allow runs for workflows the user can view (own or shared).
  const { data, error } = await db
    .from("workflows")
    .select("id, user_id, type, title, flow_config")
    .eq("id", workflowId)
    .single();
  if (error || !data) return null;
  // Re-use the RLS function semantics via a direct query; the server uses
  // service-role so we must enforce access ourselves.
  const normalizedEmail = (userEmail ?? "").trim().toLowerCase();
  const ownerId = (data as { user_id?: string | null }).user_id ?? null;
  if (ownerId === userId) return data as Record<string, unknown>;
  if (!normalizedEmail) return null;
  const { data: share } = await db
    .from("workflow_shares")
    .select("id")
    .eq("workflow_id", workflowId)
    .eq("shared_with_email", normalizedEmail)
    .maybeSingle();
  if (!share) return null;
  return data as Record<string, unknown>;
}

async function loadRunOr404(runId: string, userId: string, db: Db) {
  const { data, error } = await db
    .from("workflow_runs")
    .select("*")
    .eq("id", runId)
    .maybeSingle();
  if (error || !data) return null;
  const run = data as WorkflowRunRecord;
  if (run.user_id !== userId) return null;
  return run;
}

async function documentTextForRun(params: {
  documentId: string;
  fileType: string | null;
  filename: string;
  db: Db;
}): Promise<string> {
  const { documentId, fileType, filename, db } = params;
  const current = await loadCurrentVersionBytes(documentId, db);
  let raw: ArrayBuffer | null = null;
  if (current) {
    raw = current.bytes.buffer.slice(
      current.bytes.byteOffset,
      current.bytes.byteOffset + current.bytes.byteLength,
    ) as ArrayBuffer;
  } else {
    // Fallback: try to read the original upload bytes via active version.
    const active = await db
      .from("document_versions")
      .select("storage_path")
      .eq("document_id", documentId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const path = (active?.data as { storage_path?: string } | null)?.storage_path;
    if (path) raw = await downloadFile(path);
  }
  if (!raw) return `--- ${filename} ---\n\n(Document could not be read.)`;

  const asBuffer = Buffer.from(raw);
  const normalizedType = (fileType ?? "").toLowerCase();
  let text = "";
  if (normalizedType === "pdf" || asBuffer.slice(0, 5).toString("utf8") === "%PDF-") {
    text = await extractPdfText(raw);
  } else if (normalizedType === "typ" || normalizedType === "tex") {
    text = asBuffer.toString("utf8");
  } else {
    text = await extractDocxBodyText(asBuffer);
  }
  return `--- ${filename} ---\n\n${text || "(No text extracted.)"}`;
}

function safeDocxFilename(title: string): string {
  const stem = title.replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 70) || "analyse-workflow";
  return stem.toLowerCase().endsWith(".docx") ? stem : `${stem}.docx`;
}

function isMarkdownTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.includes("|");
}

function parseMarkdownTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isMarkdownSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, "")));
}

function parseMarkdownTable(
  lines: string[],
  startIndex: number,
): { table: NonNullable<GeneratedSection["table"]>; nextIndex: number } | null {
  if (!isMarkdownTableRow(lines[startIndex] ?? "")) return null;
  const headers = parseMarkdownTableRow(lines[startIndex] ?? "");
  const separator = parseMarkdownTableRow(lines[startIndex + 1] ?? "");
  if (headers.length === 0 || !isMarkdownSeparatorRow(separator)) return null;

  const rows: string[][] = [];
  let index = startIndex + 2;
  while (index < lines.length && isMarkdownTableRow(lines[index] ?? "")) {
    const cells = parseMarkdownTableRow(lines[index] ?? "");
    if (!isMarkdownSeparatorRow(cells)) {
      rows.push(headers.map((_, cellIndex) => cells[cellIndex] ?? ""));
    }
    index += 1;
  }
  return { table: { headers, rows }, nextIndex: index };
}

function finalTextToDocxSections(text: string): GeneratedSection[] {
  const sections: GeneratedSection[] = [];
  const lines = text.split(/\r?\n/);
  let current: GeneratedSection | null = null;
  const flush = () => {
    if (current && ((current.heading ?? "").trim() || (current.content ?? "").trim() || current.table)) {
      sections.push(current);
    }
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flush();
      current = { heading: heading[2].trim(), level: heading[1].length, content: "" };
      continue;
    }
    const parsedTable = parseMarkdownTable(lines, i);
    if (parsedTable) {
      if (!current) current = { heading: "Analyse", level: 0, content: "" };
      current.table = parsedTable.table;
      flush();
      i = parsedTable.nextIndex - 1;
      continue;
    }
    if (!current) current = { heading: "Analyse", level: 0, content: "" };
    current.content = `${current.content ?? ""}${line}\n`;
  }
  flush();
  return sections.length ? sections : [{ heading: "Analyse", content: text, level: 0 }];
}

async function createWorkflowDocx(params: {
  db: Db;
  userId: string;
  projectId: string | null;
  workflowTitle: string;
  finalText: string;
}): Promise<GeneratedWorkflowDocx> {
  const filename = safeDocxFilename(`${params.workflowTitle} - analyse`);
  const buffer = await renderGeneratedDocxWithSafeDocx(
    params.workflowTitle || "Analyse workflow",
    finalTextToDocxSections(params.finalText),
    { numberingStyle: "plain" },
  );
  const documentId = crypto.randomUUID();
  const storagePath = generatedDocKey(params.userId, documentId.replace(/-/g, ""), filename);
  await uploadFile(
    storagePath,
    buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );

  const { data: doc, error: docErr } = await params.db
    .from("documents")
    .insert({
      id: documentId,
      project_id: params.projectId,
      filename,
      file_type: "docx",
      user_id: params.userId,
      size_bytes: buffer.byteLength,
      status: "ready",
    })
    .select("id")
    .single();
  if (docErr || !doc?.id) throw new Error(docErr?.message || "Failed to create workflow DOCX document.");

  const { data: version, error: versionErr } = await params.db
    .from("document_versions")
    .insert({
      document_id: doc.id,
      version_number: 1,
      storage_path: storagePath,
      source: "generated",
      display_name: filename,
    })
    .select("id")
    .single();
  if (versionErr || !version?.id) throw new Error(versionErr?.message || "Failed to create workflow DOCX version.");

  await params.db.from("documents").update({ current_version_id: version.id }).eq("id", doc.id);

  return {
    filename,
    download_url: buildDownloadUrl(storagePath, filename),
    document_id: doc.id,
    version_id: version.id,
    version_number: 1,
  };
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

// GET /workflows/:workflowId/runs
workflowRunsRouter.get("/workflows/:workflowId/runs", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const db = createServerSupabase();

  const { data, error } = await db
    .from("workflow_runs")
    .select("*")
    .eq("workflow_id", workflowId)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) return void res.status(500).json({ detail: error.message });
  res.json(data ?? []);
});

// POST /workflows/:workflowId/runs
workflowRunsRouter.post("/workflows/:workflowId/runs", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { workflowId } = req.params;
  const { project_id, document_ids } = req.body as {
    project_id?: string | null;
    document_ids?: string[];
  };
  const normalizedDocIds = Array.isArray(document_ids) ? document_ids : [];

  const db = createServerSupabase();
  const wf = await loadWorkflowOr404(workflowId, userId, userEmail, db);
  if (!wf) return void res.status(404).json({ detail: "Workflow not found" });
  if ((wf.type as string) !== "flow")
    return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
  const rawFlow = (wf as { flow_config?: unknown }).flow_config;
  const flow = isFlowConfigV1(rawFlow) ? rawFlow : null;
  if (!flow) return void res.status(400).json({ detail: "Workflow flow_config is missing or invalid" });
  if (flowUsesDocuments(flow) && normalizedDocIds.length === 0) {
    return void res.status(400).json({ detail: "document_ids is required for this workflow" });
  }

  if (project_id) {
    const access = await checkProjectAccess(project_id, userId, userEmail, db);
    if (!access.ok)
      return void res.status(404).json({ detail: "Project not found" });
  }

  const inputs = { document_ids: normalizedDocIds, project_id: project_id ?? null };
  const { data, error } = await db
    .from("workflow_runs")
    .insert({
      workflow_id: workflowId,
      user_id: userId,
      project_id: project_id ?? null,
      model: DEFAULT_MAIN_MODEL,
      status: "draft",
      inputs,
      outputs: {},
    })
    .select("*")
    .single();
  if (error || !data)
    return void res.status(500).json({ detail: error?.message ?? "Failed to create run" });
  res.status(201).json(data);
});

// GET /workflow-runs/:runId
workflowRunsRouter.get("/workflow-runs/:runId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { runId } = req.params;
  const db = createServerSupabase();
  const run = await loadRunOr404(runId, userId, db);
  if (!run) return void res.status(404).json({ detail: "Run not found" });
  res.json(run);
});

// PATCH /workflow-runs/:runId/inputs
workflowRunsRouter.patch("/workflow-runs/:runId/inputs", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { runId } = req.params;
  const db = createServerSupabase();
  const run = await loadRunOr404(runId, userId, db);
  if (!run) return void res.status(404).json({ detail: "Run not found" });

  const nextInputs = { ...(run.inputs ?? {}), ...(req.body ?? {}) };
  const { data, error } = await db
    .from("workflow_runs")
    .update({ inputs: nextInputs, updated_at: new Date().toISOString() })
    .eq("id", runId)
    .eq("user_id", userId)
    .select("*")
    .single();
  if (error || !data) return void res.status(500).json({ detail: error?.message ?? "Failed to update run" });
  res.json(data);
});

// POST /workflow-runs/:runId/execute (SSE)
workflowRunsRouter.post("/workflow-runs/:runId/execute", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { runId } = req.params;
  const { model, engine, pipelex_dry_run, generate_docx } = req.body as {
    model?: string;
    engine?: "mike" | "pipelex";
    pipelex_dry_run?: boolean;
    generate_docx?: boolean;
  };
  const usePipelex = engine === "pipelex";

  const db = createServerSupabase();
  const run = await loadRunOr404(runId, userId, db);
  if (!run) return void res.status(404).json({ detail: "Run not found" });

  const wf = await loadWorkflowOr404(run.workflow_id, userId, userEmail, db);
  if (!wf) return void res.status(404).json({ detail: "Workflow not found" });

  const flowConfigRaw = (wf as { flow_config?: unknown }).flow_config;
  if (!isFlowConfigV1(flowConfigRaw)) {
    return void res.status(400).json({ detail: "Workflow flow_config is missing or invalid" });
  }

  const resolvedModel = resolveModel(
    typeof model === "string" && model.trim() ? model.trim() : FLOW_DEFAULT_PROMPT_MODEL,
    FLOW_DEFAULT_PROMPT_MODEL,
  );

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  const write = (line: string) => res.write(line);

  const sendEvent = (obj: Record<string, unknown>) => write(`data: ${JSON.stringify(obj)}\n\n`);

  try {
    // Mark running + store model
    await db
      .from("workflow_runs")
      .update({ status: "running", model: resolvedModel, updated_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("user_id", userId);

    sendEvent({ type: "thinking", isStreaming: true });

    const inputs = (run.inputs ?? {}) as Record<string, unknown>;
    const documentIds = Array.isArray(inputs.document_ids) ? (inputs.document_ids as string[]) : [];
    const needsDocuments = flowUsesDocuments(flowConfigRaw);
    const projectId = typeof inputs.project_id === "string" ? (inputs.project_id as string) : null;
    if (needsDocuments && documentIds.length === 0) {
      throw new Error("No documents selected for run.");
    }
    if (needsDocuments && !projectId) {
      throw new Error("project_id is required for document selection.");
    }

    // Load document metadata (must belong to project + be ready)
    let readyDocs: { id: string; filename: string; file_type: string | null }[] = [];
    if (needsDocuments) {
      const { data: docs, error: docsErr } = await db
        .from("documents")
        .select("id, filename, file_type, status, project_id")
        .in("id", documentIds)
        .eq("project_id", projectId!);
      if (docsErr) throw new Error(docsErr.message);
      readyDocs = (docs ?? [])
        .filter((d) => (d as { status?: string }).status === "ready")
        .map((d) => ({
          id: (d as { id: string }).id,
          filename: (d as { filename: string }).filename,
          file_type: (d as { file_type: string | null }).file_type,
        }));
      if (readyDocs.length === 0) throw new Error("Selected documents are not ready.");
    }

    // Build template variables from inputs
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(inputs)) {
      const name = normalizeVarName(k);
      if (!name) continue;
      if (typeof v === "string") vars[name] = v;
    }

    // Render documents block
    const docParts: string[] = [];
    if (needsDocuments) {
      sendEvent({ type: "doc_read_start", filename: `${readyDocs.length} document(s)` });
      for (const d of readyDocs) {
        const text = await documentTextForRun({
          documentId: d.id,
          filename: d.filename,
          fileType: d.file_type,
          db,
        });
        docParts.push(text);
        sendEvent({ type: "doc_read", filename: d.filename, document_id: d.id });
      }
    }
    vars.documents = docParts.join("\n\n");

    const apiKeys = await getUserApiKeys(userId, db);

    if (usePipelex) {
      const openaiApiKey =
        apiKeys.openai?.trim() ||
        process.env.OPENAI_API_KEY?.trim() ||
        (pipelex_dry_run === true ? "dummy-for-dry-run" : "");

      console.info("[workflow-runs] pipelex_execute_start", {
        run_id: runId,
        workflow_id: run.workflow_id,
        user_id: userId,
        document_count: readyDocs.length,
        input_keys: Object.keys(vars),
        dry_run: pipelex_dry_run === true,
      });
      const executed = await executePipelexCanvasWorkflow({
        db,
        userId,
        userEmail,
        projectId,
        workflowId: run.workflow_id,
        workflowTitle: typeof wf.title === "string" ? wf.title : "Mike Canvas Pipelex Run",
        flow: flowConfigRaw,
        inputs: vars,
        openaiApiKey,
        dryRun: pipelex_dry_run === true,
        generateDocx: generate_docx === true,
        docxTemplate: await loadDocxAnalysisTemplate(db, userId, flowConfigRaw.docx_template_id),
        runId,
        onEvent: sendEvent,
      });
      const outputs = {
        ...(run.outputs ?? {}),
        ...executed.outputs,
      };
      await db
        .from("workflow_runs")
        .update({ status: "completed", model: "pipelex:$writing-factual-cheap", outputs, updated_at: new Date().toISOString() })
        .eq("id", runId)
        .eq("user_id", userId);

      console.info("[workflow-runs] pipelex_execute_completed", {
        run_id: runId,
        workflow_id: run.workflow_id,
        output_dir: executed.pipelex.outputDir,
        method_path: executed.pipelex.methodPath,
        final_text_length: executed.finalText.length,
      });
      sendEvent({ type: "content", text: executed.finalText });
      if (executed.docx) sendEvent({ type: "doc_created", ...executed.docx });
      sendEvent({ type: "final_output", text: executed.finalText });
      sendEvent({ type: "workflow_run_completed", run_id: runId, engine: "pipelex" });
      write("data: [DONE]\n\n");
      return;
    }

    // Execute steps (v1.6: supports linear + condition/switch branches).
    let lastOutputVar = "final";
    let lastOutputText = "";
    let promptStepCount = 0;
    const stepById = new Map<string, FlowStepV1>(flowConfigRaw.steps.map((s) => [s.id, s]));
    const branchScopedIds = new Set<string>();
    const markBranchPath = (rootId?: string) => {
      if (!rootId) return;
      const stack = [rootId];
      while (stack.length) {
        const id = stack.pop();
        if (!id || branchScopedIds.has(id)) continue;
        const current = stepById.get(id);
        if (!current) continue;
        branchScopedIds.add(id);

        const explicitNext = (current as { next_step_id?: string }).next_step_id?.trim();
        if (explicitNext) stack.push(explicitNext);
        if (current.type === "condition") {
          const t = current.config?.if_true_step_id?.trim();
          const f = current.config?.if_false_step_id?.trim();
          if (t) stack.push(t);
          if (f) stack.push(f);
        }
        if (current.type === "switch") {
          for (const c of current.config?.cases ?? []) {
            const target = c.step_id?.trim();
            if (target) stack.push(target);
          }
          const defaultTarget = current.config?.default_step_id?.trim();
          if (defaultTarget) stack.push(defaultTarget);
        }
        if (current.type === "parallel") {
          for (const target of current.config?.branch_step_ids ?? []) {
            if (target.trim()) stack.push(target.trim());
          }
        }
      }
    };
    for (const s of flowConfigRaw.steps) {
      if (s.type === "condition") {
        const t = s.config?.if_true_step_id?.trim();
        const f = s.config?.if_false_step_id?.trim();
        markBranchPath(t);
        markBranchPath(f);
      }
      if (s.type === "switch") {
        for (const c of s.config?.cases ?? []) {
          const target = c.step_id?.trim();
          markBranchPath(target);
        }
        const defaultTarget = s.config?.default_step_id?.trim();
        markBranchPath(defaultTarget);
      }
      if (s.type === "parallel") {
        for (const target of s.config?.branch_step_ids ?? []) {
          markBranchPath(target.trim());
        }
      }
    }
    let responseVarFromPath: string | null = null;
    const visited = new Set<string>();
    const maxSteps = Math.max(1, flowConfigRaw.steps.length * 3);
    let cursorId: string | null = flowConfigRaw.steps[0]?.id ?? null;
    for (const step of flowConfigRaw.steps) {
      if (step.type !== "prompt") continue;
      const rawModel = step.config?.model?.trim() || FLOW_DEFAULT_PROMPT_MODEL;
      const stepModel = resolveModel(rawModel, "");
      if (!stepModel) {
        throw new Error(`Prompt block "${step.title ?? step.id}" uses an unsupported model: ${rawModel}.`);
      }
      if (!apiKeyForModel(stepModel, apiKeys)) {
        throw new Error(
          `Prompt block "${step.title ?? step.id}" uses ${stepModel}, but the ${providerLabelForModel(stepModel)} API key is not configured.`,
        );
      }
    }

    for (let guard = 0; guard < maxSteps && cursorId; guard++) {
      const step = stepById.get(cursorId);
      if (!step) break;
      if (visited.has(step.id)) {
        throw new Error(`Flow loop detected around step "${step.title ?? step.id}".`);
      }
      visited.add(step.id);

      if (step.type === "prompt") {
        promptStepCount++;
        const promptMd = step.config?.prompt_md ?? "";
        const outputVar = normalizeVarName(step.config?.output_var) ?? "final";
        const stepModel = resolveModel(step.config?.model, resolvedModel);
        lastOutputVar = outputVar;

        const compiled = substituteTemplate(promptMd, vars);
        const stepStartedAt = Date.now();
        console.info("[workflow-runs] prompt_step_start", {
          run_id: runId,
          workflow_id: run.workflow_id,
          step_id: step.id,
          title: step.title,
          model: stepModel,
          output_var: outputVar,
          prompt_chars: compiled.length,
        });
        sendEvent({ type: "tool_call_start", name: "llm_prompt", isStreaming: true });

        let fullText = "";
        const result = await streamChatWithTools({
          model: stepModel,
          systemPrompt: FLOW_SYSTEM_PROMPT,
          messages: [{ role: "user", content: compiled }],
          tools: [],
          apiKeys,
          callbacks: {
            onContentDelta(delta) {
              fullText += delta;
            },
          },
        });
        if (!fullText) fullText = result.fullText;

        if (!fullText || !fullText.trim()) {
          throw new Error(
            "Model returned an empty response. Check that the provider API key is configured and the model id is valid.",
          );
        }

        lastOutputText = fullText;
        vars[outputVar] = fullText;
        console.info("[workflow-runs] prompt_step_done", {
          run_id: runId,
          workflow_id: run.workflow_id,
          step_id: step.id,
          output_var: outputVar,
          elapsed_ms: Date.now() - stepStartedAt,
          output_chars: fullText.length,
        });
        sendEvent({ type: "content", text: fullText });
      }

      if (step.type === "parallel") {
        const branchIds = (step.config?.branch_step_ids ?? []).map((id) => id.trim()).filter(Boolean);
        if (branchIds.length === 0) throw new Error(`Parallel block "${step.title ?? step.id}" has no branches.`);
        const branchSteps = branchIds.map((id) => stepById.get(id));
        if (branchSteps.some((branch) => branch?.type !== "prompt")) {
          throw new Error(`Parallel block "${step.title ?? step.id}" can only run Prompt branches for now.`);
        }
        console.info("[workflow-runs] parallel_step_start", {
          run_id: runId,
          workflow_id: run.workflow_id,
          step_id: step.id,
          branch_count: branchSteps.length,
        });
        sendEvent({ type: "tool_call_start", name: "parallel_prompts", isStreaming: true });
        const results = await Promise.all(
          (branchSteps as Extract<FlowStepV1, { type: "prompt" }>[]).map(async (branch) => {
            promptStepCount++;
            const promptMd = branch.config?.prompt_md ?? "";
            const outputVar = normalizeVarName(branch.config?.output_var) ?? branch.id;
            const stepModel = resolveModel(branch.config?.model, resolvedModel);
            const compiled = substituteTemplate(promptMd, vars);
            const stepStartedAt = Date.now();
            console.info("[workflow-runs] parallel_prompt_start", {
              run_id: runId,
              workflow_id: run.workflow_id,
              parallel_step_id: step.id,
              step_id: branch.id,
              title: branch.title,
              model: stepModel,
              output_var: outputVar,
              prompt_chars: compiled.length,
            });
            let fullText = "";
            const result = await streamChatWithTools({
              model: stepModel,
              systemPrompt: FLOW_SYSTEM_PROMPT,
              messages: [{ role: "user", content: compiled }],
              tools: [],
              apiKeys,
              callbacks: {
                onContentDelta(delta) {
                  fullText += delta;
                },
              },
            });
            if (!fullText) fullText = result.fullText;
            if (!fullText || !fullText.trim()) {
              throw new Error(`Prompt branch "${branch.title ?? branch.id}" returned an empty response.`);
            }
            console.info("[workflow-runs] parallel_prompt_done", {
              run_id: runId,
              workflow_id: run.workflow_id,
              parallel_step_id: step.id,
              step_id: branch.id,
              output_var: outputVar,
              elapsed_ms: Date.now() - stepStartedAt,
              output_chars: fullText.length,
            });
            return { outputVar, fullText };
          }),
        );
        for (const result of results) {
          vars[result.outputVar] = result.fullText;
          lastOutputVar = result.outputVar;
          lastOutputText = result.fullText;
          sendEvent({ type: "content", text: result.fullText });
        }
      }

      if (step.type === "note") {
        cursorId = nextStepIdLinear(flowConfigRaw.steps, step.id);
        continue;
      }

      if (step.type === "condition") {
        const varName = normalizeVarName(step.config?.var);
        const expected = (step.config?.equals ?? "").trim();
        const actual = varName ? (vars[varName] ?? "") : "";
        const isTrue = expected.length > 0 && actual.trim() === expected;
        const routedId = isTrue ? step.config?.if_true_step_id : step.config?.if_false_step_id;
        cursorId = typeof routedId === "string" && routedId.trim() ? routedId : nextStepIdLinear(flowConfigRaw.steps, step.id);
        continue;
      }

      if (step.type === "switch") {
        const varName = normalizeVarName(step.config?.var);
        const actual = varName ? (vars[varName] ?? "") : "";
        const match = (step.config?.cases ?? []).find((c) => (c.value ?? "").trim() === actual.trim());
        const routedId = match?.step_id ?? step.config?.default_step_id;
        cursorId = typeof routedId === "string" && routedId.trim() ? routedId : nextStepIdLinear(flowConfigRaw.steps, step.id);
        continue;
      }

      if (step.type === "response") {
        responseVarFromPath = normalizeVarName(step.config?.source_var) ?? responseVarFromPath;
      }

      const explicitNext = (step as { next_step_id?: string }).next_step_id;
      if (typeof explicitNext === "string" && explicitNext.trim()) {
        cursorId = explicitNext;
      } else if (branchScopedIds.has(step.id)) {
        // Branch prompt/step should not auto-fallthrough to sibling by list order.
        cursorId = null;
      } else {
        cursorId = nextStepIdLinear(flowConfigRaw.steps, step.id);
      }
    }
    if (promptStepCount === 0) {
      throw new Error("This flow has no Prompt step to execute.");
    }

    // If a Response step exists, use its source_var as the final output.
    const responseVar = responseVarFromPath;
    const finalText =
      responseVar && typeof vars[responseVar] === "string"
        ? vars[responseVar]
        : lastOutputText;

    const outputs = {
      ...(run.outputs ?? {}),
      [lastOutputVar]: lastOutputText,
      final: finalText,
    };
    let docx: GeneratedWorkflowDocx | null = null;
    if (generate_docx === true) {
      docx = await createWorkflowDocx({
        db,
        userId,
        projectId,
        workflowTitle: typeof wf.title === "string" ? wf.title : "Analyse workflow",
        finalText,
      });
      Object.assign(outputs, { docx });
    }
    let html: GeneratedWorkflowHtml | null = null;
    if (flowConfigRaw.html_template_document_id) {
      if (!projectId) throw new Error("Canvas HTML template rendering requires a project_id.");
      const templateProjectId = flowConfigRaw.html_template_project_id?.trim()
        || await resolveHtmlTemplateProjectId({
          db,
          userId,
          userEmail,
          documentId: flowConfigRaw.html_template_document_id,
        });
      if (!templateProjectId) throw new Error("HTML template document not found or not ready.");
      sendEvent({ type: "tool_call_start", name: "render_html_template", isStreaming: true });
      html = await renderHtmlTemplateForProject({
        db,
        userId,
        userEmail,
        projectId: templateProjectId,
        outputProjectId: projectId,
        templateDocumentId: flowConfigRaw.html_template_document_id,
        data: parseStrictJsonObject(finalText),
        disabledZoneIds: Object.entries(flowConfigRaw.html_template_zone_mapping ?? {})
          .filter(([, mapping]) => mapping?.disabled === true)
          .map(([zoneId]) => zoneId),
        outputTitle: `${typeof wf.title === "string" ? wf.title : "Canvas"} - rendu HTML`,
        saveToProject: true,
      });
      Object.assign(outputs, { html });
    }
    await db
      .from("workflow_runs")
      .update({ status: "completed", outputs, updated_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("user_id", userId);

    if (docx) sendEvent({ type: "doc_created", ...docx });
    if (html) sendEvent({ type: "html_created", ...html });
    sendEvent({ type: "final_output", text: finalText });
    sendEvent({ type: "workflow_run_completed", run_id: runId });
    write("data: [DONE]\n\n");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .from("workflow_runs")
      .update({ status: "failed", outputs: { ...(run.outputs ?? {}), error: message }, updated_at: new Date().toISOString() })
      .eq("id", runId)
      .eq("user_id", userId);

    try {
      sendEvent({ type: "error", message });
      write("data: [DONE]\n\n");
    } catch {
      /* ignore */
    }
  } finally {
    res.end();
  }
});
