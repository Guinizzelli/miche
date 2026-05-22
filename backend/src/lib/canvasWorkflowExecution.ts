import crypto from "crypto";
import { buildDownloadUrl } from "./downloadTokens";
import { renderGeneratedDocxWithSafeDocx, type GeneratedSection } from "./docxGeneration";
import { runFlowWithPipelex } from "./pipelexCanvas";
import { createServerSupabase } from "./supabase";
import { generatedDocKey, uploadFile } from "./storage";

type Db = ReturnType<typeof createServerSupabase>;

export type CanvasFlowConfigV1 = {
  version: 1;
  steps: CanvasFlowStepV1[];
  pipelex_mthds?: string;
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

export async function executePipelexCanvasWorkflow(params: {
  db: Db;
  userId: string;
  projectId: string | null;
  workflowId: string;
  workflowTitle: string;
  flow: CanvasFlowConfigV1;
  inputs: Record<string, string>;
  openaiApiKey: string;
  dryRun?: boolean;
  generateDocx?: boolean;
  runId?: string;
  onEvent?: (event: CanvasWorkflowEvent) => void;
}) {
  const {
    db,
    userId,
    projectId,
    workflowId,
    workflowTitle,
    flow,
    inputs,
    openaiApiKey,
    dryRun = false,
    generateDocx = false,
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
      projectId,
      workflowTitle: workflowTitle || "Analyse workflow",
      finalText: result.finalText,
    });
    outputs.docx = docx;
    onEvent?.({
      type: "pipelex_status",
      phase: "docx",
      status: "done",
      message: "DOCX final genere.",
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
    pipelex: {
      outputDir: result.outputDir,
      methodPath: result.methodPath,
      method: result.method,
    },
  };
}
