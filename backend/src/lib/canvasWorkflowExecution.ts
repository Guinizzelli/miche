import crypto from "crypto";
import { buildDownloadUrl } from "./downloadTokens";
import { renderGeneratedDocxWithSafeDocx, type GeneratedSection } from "./docxGeneration";
import {
  parseTemplateJsonOutput,
  renderAnalysisTemplateSections,
  templateTitle,
  type DocxAnalysisTemplate,
} from "./docxAnalysisTemplates";
import { runFlowWithPipelex } from "./pipelexCanvas";
import { createServerSupabase } from "./supabase";
import { generatedDocKey, uploadFile } from "./storage";
import {
  renderHtmlTemplateForProject,
  resolveHtmlTemplateProjectId,
  type GeneratedWorkflowHtml,
} from "./htmlTemplates";

type Db = ReturnType<typeof createServerSupabase>;

export type CanvasFlowConfigV1 = {
  version: 1;
  steps: CanvasFlowStepV1[];
  pipelex_mthds?: string;
  docx_template_id?: string;
  html_template_document_id?: string;
  html_template_project_id?: string;
  html_template_zone_mapping?: Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;
};

export type CanvasFlowStepV1 =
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

export type GeneratedWorkflowDocx = {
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

export type CanvasWorkflowEvent = Record<string, unknown>;

export function isCanvasFlowConfigV1(value: unknown): value is CanvasFlowConfigV1 {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (v.version !== 1) return false;
  if (!Array.isArray(v.steps)) return false;
  return true;
}

export function canvasFlowUsesDocuments(flow: CanvasFlowConfigV1): boolean {
  return flow.steps.some((s) => s.type === "documents");
}

export function normalizeCanvasVarName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) return null;
  return trimmed;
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

export async function createCanvasWorkflowDocx(params: {
  db: Db;
  userId: string;
  userEmail?: string | null;
  projectId: string | null;
  workflowTitle: string;
  finalText: string;
  template?: DocxAnalysisTemplate | null;
}): Promise<GeneratedWorkflowDocx> {
  const parsedTemplateData = params.template ? parseTemplateJsonOutput(params.finalText) : null;
  if (params.template && !parsedTemplateData) {
    throw new Error(`Canvas DOCX template "${params.template.title}" expected a valid JSON final output, but the workflow returned free text.`);
  }
  const title = params.template && parsedTemplateData
    ? templateTitle(params.template, parsedTemplateData, params.workflowTitle || "Analyse workflow")
    : params.workflowTitle || "Analyse workflow";
  const filename = safeDocxFilename(`${params.workflowTitle} - analyse`);
  const sections = params.template && parsedTemplateData
    ? renderAnalysisTemplateSections(params.template, parsedTemplateData)
    : finalTextToDocxSections(params.finalText);
  const buffer = await renderGeneratedDocxWithSafeDocx(
    title,
    sections,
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

export async function executePipelexCanvasWorkflow(params: {
  db: Db;
  userId: string;
  userEmail?: string | null;
  projectId: string | null;
  workflowId: string;
  workflowTitle: string;
  flow: CanvasFlowConfigV1;
  inputs: Record<string, string>;
  openaiApiKey: string;
  dryRun?: boolean;
  generateDocx?: boolean;
  docxTemplate?: DocxAnalysisTemplate | null;
  runId?: string;
  onEvent?: (event: CanvasWorkflowEvent) => void;
}) {
  const {
    db,
    userId,
    userEmail,
    projectId,
    workflowId,
    workflowTitle,
    flow,
    inputs,
    openaiApiKey,
    dryRun = false,
    generateDocx = false,
    docxTemplate = null,
    runId,
    onEvent,
  } = params;
  if (!openaiApiKey.trim()) {
    throw new Error("Pipelex mode requires an OpenAI API key in Mike settings or OPENAI_API_KEY.");
  }

  const pipelexSteps = flow.steps
    .filter((step) => step.type === "prompt")
    .map((step, index) => ({
      id: step.id,
      title: step.title || step.id,
      output_var: step.config?.output_var || null,
      index: index + 1,
    }));
  onEvent?.({
    type: "pipelex_status",
    phase: "plan",
    status: "done",
    message: `${pipelexSteps.length} bloc(s) IA prevu(s).`,
    steps: pipelexSteps,
  });

  console.info("[canvas-workflow] pipelex_execute_start", {
    run_id: runId ?? null,
    workflow_id: workflowId,
    user_id: userId,
    input_keys: Object.keys(inputs),
    dry_run: dryRun,
  });

  onEvent?.({ type: "tool_call_start", name: "pipelex_canvas", isStreaming: true });
  const result = await runFlowWithPipelex({
    flow,
    title: workflowTitle || "Mike Canvas Pipelex Run",
    inputs,
    openaiApiKey,
    dryRun,
    onProgress: (progress) => {
      onEvent?.({ type: "pipelex_status", ...progress });
    },
  });

  const outputs: Record<string, unknown> = {
    final: result.finalText,
    pipelex: {
      enabled: true,
      dry_run: dryRun,
      output_dir: result.outputDir,
      method_path: result.methodPath,
      saved_bundle: typeof flow.pipelex_mthds === "string" && flow.pipelex_mthds.trim().length > 0,
    },
  };

  let docx: GeneratedWorkflowDocx | null = null;
  if (generateDocx) {
    onEvent?.({
      type: "pipelex_status",
      phase: "docx",
      status: "start",
      message: "Generation du DOCX final...",
    });
    docx = await createCanvasWorkflowDocx({
      db,
      userId,
      userEmail,
      projectId,
      workflowTitle: workflowTitle || "Analyse workflow",
      finalText: result.finalText,
      template: docxTemplate,
    });
    outputs.docx = docx;
    onEvent?.({
      type: "pipelex_status",
      phase: "docx",
      status: "done",
      message: "DOCX final genere.",
    });
  }

  let html: (GeneratedWorkflowHtml & { variables?: unknown }) | null = null;
  if (flow.html_template_document_id) {
    if (!projectId) throw new Error("Canvas HTML template rendering requires a project_id.");
    const templateProjectId = flow.html_template_project_id?.trim()
      || await resolveHtmlTemplateProjectId({
        db,
        userId,
        userEmail,
        documentId: flow.html_template_document_id,
      });
    if (!templateProjectId) throw new Error("HTML template document not found or not ready.");
    onEvent?.({
      type: "pipelex_status",
      phase: "html",
      status: "start",
      message: "Rendu du template HTML final...",
    });
    html = await renderHtmlTemplateForProject({
      db,
      userId,
      userEmail,
      projectId: templateProjectId,
      outputProjectId: projectId,
      templateDocumentId: flow.html_template_document_id,
      data: parseStrictJsonObject(result.finalText),
      disabledZoneIds: Object.entries(flow.html_template_zone_mapping ?? {})
        .filter(([, mapping]) => mapping?.disabled === true)
        .map(([zoneId]) => zoneId),
      outputTitle: `${workflowTitle || "Canvas"} - rendu HTML`,
      saveToProject: true,
    });
    outputs.html = html;
    onEvent?.({
      type: "html_created",
      ...html,
    });
    onEvent?.({
      type: "pipelex_status",
      phase: "html",
      status: "done",
      message: "HTML final genere.",
    });
  }

  console.info("[canvas-workflow] pipelex_execute_completed", {
    run_id: runId ?? null,
    workflow_id: workflowId,
    output_dir: result.outputDir,
    method_path: result.methodPath,
    final_text_length: result.finalText.length,
  });

  return {
    finalText: result.finalText,
    outputs,
    docx,
    html,
    pipelex: {
      outputDir: result.outputDir,
      methodPath: result.methodPath,
      method: result.method,
    },
  };
}
