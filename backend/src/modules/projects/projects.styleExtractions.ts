import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { DbJobDeferredError, type Db, type DbJob } from "../../lib/dbq/types";
import { enqueueDbJob } from "../../lib/dbq/enqueue";
import { mapWithConcurrency } from "../../lib/concurrency";
import { checkProjectAccess } from "../../lib/access";
import { can } from "../../lib/permissions";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { readStoredDocumentText } from "../documents/documents.service";
import { resolveUserChatSelection } from "../user/user.service";
import { completeTextWithUsage, providerForModel } from "../../lib/llm";
import { getEffectiveApiKeys } from "../../lib/providerCredentials";
import { isUuid } from "../../lib/uuid";
import { parseAndVerifyStyleAnalysis } from "./projects.styleAnalysis";
import { STYLE_PROFILE_PROMPT_VERSION, styleProfileInputHash } from "./projects.styleProfiles";
import {
  AXIS_MAX_OUTPUT_TOKENS,
  PHONETIC_AXES,
  STYLE_ANALYSIS_SYSTEM_PROMPT,
  STYLE_AXES,
  STYLE_AXIS_LABELS,
  STYLE_PROMPT_VERSION,
  compactPhoneticPromptData,
  promptForStyleAxis,
  type StyleAxis,
} from "./projects.stylePrompts";

const MAX_DOCUMENTS_PER_RUN = 20;
const MAX_SOURCE_CHARACTERS = 120_000;
const PHONETIC_ENGINE_VERSION = "phonemizer-3.3.0-espeak-ng-fr-v2";
const DEFAULT_VANILLA_REPETITIONS = 1;
const MAX_VANILLA_REPETITIONS = 4;
const PYTHON_TIMEOUT_MS = 120_000;
const PYTHON_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const STYLE_ANALYSIS_STALE_AFTER_MS = 10 * 60_000;
const STYLE_ANALYSIS_DUPLICATE_RETRY_MS = 30_000;

type ProjectStyleExtractionFailure =
  | { ok: false; kind: "not_found" }
  | { ok: false; kind: "forbidden"; detail: string }
  | { ok: false; kind: "validation"; detail: string }
  | { ok: false; kind: "model"; status: number; code: string; detail: string }
  | { ok: false; kind: "conflict"; detail: string }
  | { ok: false; kind: "error"; error: unknown };

type CreateRunResult =
  | { ok: true; data: { id: string; queued: number; failed: number; model_id: string } }
  | ProjectStyleExtractionFailure;

type PhoneticWord = {
  word_index: number;
  sentence_index: number;
  start_char: number;
  end_char: number;
  text: string;
  ipa: string;
};

type PhoneticSentence = {
  sentence_index: number;
  start_char: number;
  end_char: number;
  text: string;
  contextual_ipa: string;
  words: PhoneticWord[];
  estimated_syllable_count: number;
  syllable_estimate_is_heuristic: boolean;
};

type PhoneticPattern = {
  kind: string;
  phonemes: string;
  occurrences: Array<{ word_index: number; start_char: number; end_char: number }>;
};

type PhoneticOutput = {
  engine: string;
  language: string;
  status: "ready";
  sentences: PhoneticSentence[];
  summary: Record<string, unknown>;
  sound_patterns: { patterns: PhoneticPattern[] };
  limitations: string[];
  duration_ms: number;
};

type PhoneticArtifact =
  | { id: string; status: "ready"; data: PhoneticOutput }
  | { id: string; status: "unavailable" };

const phoneticWork = new Map<string, Promise<PhoneticArtifact>>();

function axisArray(value: unknown): StyleAxis[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const unique = [...new Set(value)];
  if (unique.some((axis) => typeof axis !== "string" || !(STYLE_AXES as readonly string[]).includes(axis))) return null;
  return unique as StyleAxis[];
}

export function styleExtractionRunStatus(counts: { queued: number; running: number; completed: number; failed: number }) {
  const total = counts.queued + counts.running + counts.completed + counts.failed;
  if (total === 0) return "failed";
  const active = counts.queued + counts.running;
  if (active > 0) return counts.completed + counts.failed > 0 ? "partial" : counts.running > 0 ? "running" : "queued";
  if (counts.failed > 0) return counts.completed > 0 ? "partial" : "failed";
  return "completed";
}

export function styleExtractionClaimAction(
  status: string,
  startedAt: string | null,
  now = Date.now(),
): "claim_queued" | "claim_stale" | "defer" | "skip" {
  if (status === "queued") return "claim_queued";
  if (status !== "running") return "skip";
  const startedAtMs = startedAt ? Date.parse(startedAt) : Number.NaN;
  return !Number.isFinite(startedAtMs) || now - startedAtMs >= STYLE_ANALYSIS_STALE_AFTER_MS
    ? "claim_stale"
    : "defer";
}

function configuredVanillaRepetitions(): number {
  const value = Number(process.env.STYLE_ANALYSIS_VANILLA_REPETITIONS);
  return Number.isInteger(value) && value >= 1 && value <= MAX_VANILLA_REPETITIONS
    ? value
    : DEFAULT_VANILLA_REPETITIONS;
}

function pythonPath(): string {
  return process.env.STYLE_PHONETICS_PYTHON_PATH?.trim()
    || process.env.DOCWOW_PYTHON_PATH?.trim()
    || (process.platform === "win32" ? "python" : "python3");
}

function phoneticScriptPath(): string {
  return resolve(__dirname, "../../../python/style_phonetics.py");
}

function runLocalPhoneticizer(text: string): Promise<PhoneticOutput> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(pythonPath(), [phoneticScriptPath()], { stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    const timeout = setTimeout(() => child.kill("SIGKILL"), PYTHON_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes > PYTHON_MAX_OUTPUT_BYTES) child.kill("SIGKILL");
      else stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (Buffer.concat(stderr).length < 16_000) stderr.push(chunk);
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      rejectPromise(error);
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (code !== 0) return rejectPromise(new Error(`phonetic_worker_exit_${code ?? "signal"}`));
      try {
        const parsed = JSON.parse(Buffer.concat(stdout).toString("utf8")) as PhoneticOutput;
        if (parsed.status !== "ready" || !Array.isArray(parsed.sentences)) throw new Error("phonetic_worker_invalid_output");
        resolvePromise(parsed);
      } catch {
        rejectPromise(new Error(stderr.length ? "phonetic_worker_invalid_output" : "phonetic_worker_empty_output"));
      }
    });
    child.stdin.end(JSON.stringify({ text }));
  });
}

async function getOrCreatePhoneticArtifact(
  db: Db,
  args: { documentId: string; versionId: string; text: string },
): Promise<PhoneticArtifact> {
  const key = `${args.documentId}:${args.versionId}:${PHONETIC_ENGINE_VERSION}`;
  const pending = phoneticWork.get(key);
  if (pending) return pending;
  const work: Promise<PhoneticArtifact> = (async (): Promise<PhoneticArtifact> => {
    const { data: cached, error: readError } = await db
      .from("style_phonetic_artifacts")
      .select("id, status, data")
      .eq("document_id", args.documentId)
      .eq("document_version_id", args.versionId)
      .eq("engine_version", PHONETIC_ENGINE_VERSION)
      .maybeSingle();
    if (readError) throw readError;
    if (cached?.status === "ready" && cached.data) {
      return { id: cached.id as string, status: "ready", data: cached.data as PhoneticOutput };
    }
    let data: PhoneticOutput;
    try {
      data = await runLocalPhoneticizer(args.text);
    } catch {
      const { data: saved, error } = await db.from("style_phonetic_artifacts").upsert({
        document_id: args.documentId,
        document_version_id: args.versionId,
        engine_version: PHONETIC_ENGINE_VERSION,
        status: "failed",
        data: null,
        duration_ms: null,
        error_code: "phonemizer_unavailable",
        updated_at: new Date().toISOString(),
      }, { onConflict: "document_id,document_version_id,engine_version" })
        .select("id")
        .single();
      if (error || !saved) throw error ?? new Error("phonetic_artifact_save_failed");
      return { id: saved.id as string, status: "unavailable" };
    }
    const { data: saved, error } = await db.from("style_phonetic_artifacts").upsert({
      document_id: args.documentId,
      document_version_id: args.versionId,
      engine_version: PHONETIC_ENGINE_VERSION,
      status: "ready",
      data,
      duration_ms: data.duration_ms,
      error_code: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "document_id,document_version_id,engine_version" })
      .select("id")
      .single();
    if (error || !saved) throw error ?? new Error("phonetic_artifact_save_failed");
    return { id: saved.id as string, status: "ready", data };
  })();
  phoneticWork.set(key, work);
  try {
    return await work;
  } finally {
    phoneticWork.delete(key);
  }
}

async function updateRunTimestamp(db: Db, runId: string): Promise<void> {
  await db.from("style_extraction_runs")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", runId);
}

async function claimStyleExtractionResult(
  db: Db,
  result: { id: string; status: string; started_at: string | null },
): Promise<string | null> {
  const action = styleExtractionClaimAction(result.status, result.started_at);
  if (action === "skip") return null;
  if (action === "defer") {
    throw new DbJobDeferredError(
      new Date(Date.now() + STYLE_ANALYSIS_DUPLICATE_RETRY_MS).toISOString(),
      "style_analysis_already_running",
    );
  }

  const claimedAt = new Date().toISOString();
  let claim = db.from("style_extraction_results").update({
    status: "running",
    started_at: claimedAt,
    completed_at: null,
    error_code: null,
    duration_ms: null,
    updated_at: claimedAt,
  }).eq("id", result.id);
  if (action === "claim_queued") {
    claim = claim.eq("status", "queued");
  } else {
    claim = claim.eq("status", "running");
    claim = result.started_at
      ? claim.eq("started_at", result.started_at)
      : claim.is("started_at", null);
  }
  const { data, error } = await claim.select("id").maybeSingle();
  if (error) throw error;
  if (data) return claimedAt;

  const { data: latest, error: latestError } = await db.from("style_extraction_results")
    .select("status, started_at")
    .eq("id", result.id)
    .maybeSingle();
  if (latestError) throw latestError;
  if (!latest || latest.status === "completed" || latest.status === "failed") return null;
  throw new DbJobDeferredError(
    new Date(Date.now() + STYLE_ANALYSIS_DUPLICATE_RETRY_MS).toISOString(),
    "style_analysis_claim_raced",
  );
}

export async function createProjectStyleExtractionRun(
  db: Db,
  args: {
    projectId: string;
    userId: string;
    userEmail?: string;
    documentIds: unknown;
    axes: unknown;
    model?: unknown;
  },
): Promise<CreateRunResult> {
  const axes = axisArray(args.axes);
  const documentIds = Array.isArray(args.documentIds)
    ? [...new Set(args.documentIds.filter((id): id is string => typeof id === "string"))]
    : [];
  if (!axes) return { ok: false, kind: "validation", detail: "Select at least one analysis dimension." };
  if (documentIds.length === 0 || documentIds.length > MAX_DOCUMENTS_PER_RUN
    || documentIds.length !== (Array.isArray(args.documentIds) ? args.documentIds.length : 0)) {
    return { ok: false, kind: "validation", detail: `Select between 1 and ${MAX_DOCUMENTS_PER_RUN} distinct documents.` };
  }
  if (!isUuid(args.projectId) || documentIds.some((id) => !isUuid(id))) {
    return { ok: false, kind: "validation", detail: "Project and document identifiers must be valid UUIDs." };
  }

  const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
  if (!access.ok) return { ok: false, kind: "not_found" };
  if (!can(access.projectRole, "content.edit")) {
    return { ok: false, kind: "forbidden", detail: "You do not have permission to run analyses in this project." };
  }

  const selection = await resolveUserChatSelection(db, {
    userId: args.userId,
    requestedModel: typeof args.model === "string" ? args.model : null,
    orgId: access.project.org_id,
  });
  if (!selection.ok) {
    return { ok: false, kind: "model", status: selection.status, code: selection.code, detail: selection.detail };
  }

  const { data: documents, error: documentsError } = await db
    .from("documents")
    .select("id, filename, current_version_id, status")
    .eq("project_id", args.projectId)
    .in("id", documentIds);
  if (documentsError) return { ok: false, kind: "error", error: documentsError };
  const docs = (documents ?? []) as {
    id: string; filename: string; current_version_id: string | null; status: string;
  }[];
  if (docs.length !== documentIds.length) return { ok: false, kind: "not_found" };

  const sourceRows = await Promise.all(docs.map(async (doc) => {
    if (!doc.current_version_id || doc.status !== "ready") {
      return { ok: false as const, filename: doc.filename, detail: "One or more selected documents are still processing or have no active version." };
    }
    const stored = await readStoredDocumentText(db, {
      userId: args.userId,
      userEmail: args.userEmail,
      documentId: doc.id,
      versionId: doc.current_version_id,
    });
    if (!stored || stored.status !== "ready" || !stored.text?.trim()) {
      return { ok: false as const, filename: doc.filename, detail: "One or more selected documents do not have searchable text yet. Wait for text extraction to finish, then retry." };
    }
    if (stored.text.length > MAX_SOURCE_CHARACTERS) {
      return { ok: false as const, filename: doc.filename, detail: `A selected document exceeds the ${MAX_SOURCE_CHARACTERS.toLocaleString()}-character analysis limit.` };
    }
    return {
      ok: true as const,
      doc,
      text: stored.text,
      inputHash: createHash("sha256").update(stored.text, "utf8").digest("hex"),
    };
  }));
  const rejected = sourceRows.find((row) => !row.ok);
  if (rejected && !rejected.ok) return { ok: false, kind: "conflict", detail: rejected.detail };
  const sources = sourceRows as { ok: true; doc: typeof docs[number]; text: string; inputHash: string }[];

  const repetitions = axes.includes("vanilla") ? configuredVanillaRepetitions() : 1;
  const runId = randomUUID();
  const corpusHash = createHash("sha256").update(JSON.stringify(sources
    .map(({ doc, inputHash }) => ({ document_id: doc.id, document_version_id: doc.current_version_id, input_hash: inputHash }))
    .sort((left, right) => left.document_version_id!.localeCompare(right.document_version_id!))), "utf8").digest("hex");
  const modelParameters = {
    maxOutputTokensByAxis: Object.fromEntries(axes.map((axis) => [axis, AXIS_MAX_OUTPUT_TOKENS[axis]])),
    reasoning: "none (normalized by model adapter when supported)",
    retention: "Mike provider policy; no additional chat history or context",
  };
  const { error: runError } = await db.from("style_extraction_runs").insert({
    id: runId,
    project_id: args.projectId,
    user_id: args.userId,
    user_email: args.userEmail ?? null,
    selected_axes: axes,
    model_id: selection.selectedModel,
    model_parameters: modelParameters,
    prompt_version: STYLE_PROMPT_VERSION,
    vanilla_repetitions: repetitions,
    corpus_hash: corpusHash,
  });
  if (runError) return { ok: false, kind: "error", error: runError };

  const rows = sources.flatMap(({ doc, inputHash }) => axes.flatMap((axis) =>
    Array.from({ length: axis === "vanilla" ? repetitions : 1 }, (_, index) => ({
      id: randomUUID(),
      run_id: runId,
      document_id: doc.id,
      document_version_id: doc.current_version_id!,
      input_hash: inputHash,
      axis,
      repetition: index + 1,
      status: "queued",
      phonetic_status: PHONETIC_AXES.has(axis) ? "pending" : "not_required",
      model_id: selection.selectedModel,
      model_parameters: {
        maxOutputTokens: AXIS_MAX_OUTPUT_TOKENS[axis],
        reasoning: "none (normalized by model adapter when supported)",
        provider: providerForModel(selection.selectedModel),
      },
      prompt_version: STYLE_PROMPT_VERSION,
    })),
  ));
  const { error: insertError } = await db.from("style_extraction_results").insert(rows);
  if (insertError) {
    const { error: cleanupError } = await db.from("style_extraction_runs").delete().eq("id", runId);
    return {
      ok: false,
      kind: "error",
      error: cleanupError
        ? new AggregateError([insertError, cleanupError], "Could not create or clean up a style extraction run.")
        : insertError,
    };
  }

  const enqueueResults = await mapWithConcurrency(rows, 8, async (row) => {
    try {
      await enqueueDbJob(db, {
        kind: "style_extraction.analyze",
        payload: { resultId: row.id },
        dedupeKey: `style-extraction:${row.id}`,
        maxAttempts: 3,
      });
      return "queued" as const;
    } catch {
      const { error } = await db.from("style_extraction_results").update({
        status: "failed",
        error_code: "job_enqueue_failed",
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", row.id);
      if (error) throw error;
      return "failed" as const;
    }
  });
  const queued = enqueueResults.filter((status) => status === "queued").length;
  const failed = enqueueResults.length - queued;
  await updateRunTimestamp(db, runId);
  return ok({ id: runId, queued, failed, model_id: selection.selectedModel });
}

export async function getProjectStyleExtractionRun(
  db: Db,
  args: { projectId: string; runId: string; userId: string; userEmail?: string },
): Promise<ServiceResult<Record<string, unknown>>> {
  if (!isUuid(args.projectId) || !isUuid(args.runId)) return failure("not_found", "Analysis not found.");
  const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found.");
  const { data: run, error } = await db.from("style_extraction_runs")
    .select("id, selected_axes, model_id, model_parameters, prompt_version, vanilla_repetitions, corpus_hash, created_at, updated_at")
    .eq("id", args.runId)
    .eq("project_id", args.projectId)
    .maybeSingle();
  if (error) return internalFailure(error);
  if (!run) return failure("not_found", "Analysis not found.");
  const { data: rows, error: rowsError } = await db.from("style_extraction_results")
    .select("id, document_id, document_version_id, axis, repetition, status, model_id, model_parameters, prompt_version, input_hash, parsed_result, parse_status, parse_error_code, phonetic_artifact_id, phonetic_status, raw_result, input_tokens, output_tokens, cost_usd, cost_status, duration_ms, error_code, started_at, completed_at, created_at")
    .eq("run_id", args.runId)
    .order("created_at", { ascending: true });
  if (rowsError) return internalFailure(rowsError);
  const results = (rows ?? []) as Record<string, unknown>[];
  const corpusHash = run.corpus_hash as string | null;
  const profileKeys = corpusHash && Array.isArray(run.selected_axes)
    ? run.selected_axes.map((axis) => ({
      axis: axis as StyleAxis,
      inputHash: styleProfileInputHash(axis as StyleAxis, results, run.model_id as string),
    })).filter((item): item is { axis: StyleAxis; inputHash: string } => !!item.inputHash)
    : [];
  const profileHashes = [...new Set(profileKeys.map((item) => item.inputHash))];
  const { data: profileRows, error: profilesError } = profileHashes.length
    ? await db.from("style_profile_syntheses")
      .select("id, axis, model_id, prompt_version, status, raw_result, parsed_result, parse_status, parse_error_code, input_tokens, output_tokens, duration_ms, error_code, created_at, completed_at")
      .eq("project_id", args.projectId)
      .eq("corpus_hash", corpusHash as string)
      .eq("model_id", run.model_id as string)
      .eq("prompt_version", STYLE_PROFILE_PROMPT_VERSION)
      .in("input_hash", profileHashes)
      .order("axis")
    : { data: [], error: null };
  if (profilesError) return internalFailure(profilesError);
  const documentIds = [...new Set(results.map((row) => row.document_id as string))];
  const { data: docs, error: docsError } = documentIds.length
    ? await db.from("documents").select("id, filename").in("id", documentIds)
    : { data: [], error: null };
  if (docsError) return internalFailure(docsError);
  const fileNames = new Map((docs ?? []).map((doc) => [doc.id as string, doc.filename as string]));
  const counts = { queued: 0, running: 0, completed: 0, failed: 0 };
  for (const row of results) counts[row.status as keyof typeof counts] += 1;
  return ok({
    ...run,
    status: styleExtractionRunStatus(counts),
    counts,
    profiles: profileRows ?? [],
    results: results.map((row) => ({
      ...row,
      document_name: fileNames.get(row.document_id as string) ?? "Document unavailable",
      axis_label: STYLE_AXIS_LABELS[row.axis as StyleAxis],
    })),
  });
}

export async function listProjectStyleExtractionRuns(
  db: Db,
  args: { projectId: string; userId: string; userEmail?: string },
): Promise<ServiceResult<Record<string, unknown>[]>> {
  if (!isUuid(args.projectId)) return failure("not_found", "Project not found.");
  const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found.");
  const { data: runs, error } = await db.from("style_extraction_runs")
    .select("id, selected_axes, model_id, prompt_version, created_at, updated_at")
    .eq("project_id", args.projectId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) return internalFailure(error);
  const runRows = (runs ?? []) as Record<string, unknown>[];
  const runIds = runRows.map((run) => run.id as string);
  const { data: resultRows, error: resultsError } = runIds.length
    ? await db.from("style_extraction_results")
      .select("run_id, status")
      .in("run_id", runIds)
    : { data: [], error: null };
  if (resultsError) return internalFailure(resultsError);
  const countsByRun = new Map<string, { queued: number; running: number; completed: number; failed: number }>();
  for (const row of resultRows ?? []) {
    const runId = row.run_id as string;
    const counts = countsByRun.get(runId) ?? { queued: 0, running: 0, completed: 0, failed: 0 };
    counts[row.status as keyof typeof counts] += 1;
    countsByRun.set(runId, counts);
  }
  return ok(runRows.map((run) => {
    const counts = countsByRun.get(run.id as string) ?? { queued: 0, running: 0, completed: 0, failed: 0 };
    return { ...run, counts, status: styleExtractionRunStatus(counts) };
  }));
}

export async function retryFailedProjectStyleExtractionResults(
  db: Db,
  args: { projectId: string; runId: string; userId: string; userEmail?: string },
): Promise<ServiceResult<{ queued: number }>> {
  if (!isUuid(args.projectId) || !isUuid(args.runId)) return failure("not_found", "Analysis not found.");
  const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found.");
  if (!can(access.projectRole, "content.edit")) {
    return failure("forbidden", "You do not have permission to retry analyses in this project.");
  }
  const { data: run, error: runError } = await db.from("style_extraction_runs")
    .select("id")
    .eq("id", args.runId)
    .eq("project_id", args.projectId)
    .maybeSingle();
  if (runError) return internalFailure(runError);
  if (!run) return failure("not_found", "Analysis not found.");
  const { data: failedRows, error } = await db.from("style_extraction_results")
    .select("id")
    .eq("run_id", args.runId)
    .eq("status", "failed");
  if (error) return internalFailure(error);
  if (!failedRows?.length) return ok({ queued: 0 });
  const ids = failedRows.map((row) => row.id as string);
  const { error: updateError } = await db.from("style_extraction_results")
    .update({ status: "queued", error_code: null, started_at: null, completed_at: null, updated_at: new Date().toISOString() })
    .in("id", ids);
  if (updateError) return internalFailure(updateError);
  let queued = 0;
  for (const id of ids) {
    try {
      await enqueueDbJob(db, {
        kind: "style_extraction.analyze",
        payload: { resultId: id },
        dedupeKey: `style-extraction:${id}`,
        maxAttempts: 3,
      });
      queued += 1;
    } catch (enqueueError) {
      const { error: failureUpdateError } = await db.from("style_extraction_results").update({
        status: "failed", error_code: "job_enqueue_failed", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", id);
      if (failureUpdateError) {
        return internalFailure(new AggregateError([enqueueError, failureUpdateError], "Failed to enqueue and record an analysis retry failure."));
      }
    }
  }
  await updateRunTimestamp(db, args.runId);
  return ok({ queued });
}

export async function handleStyleExtractionAnalyze(db: Db, job: DbJob): Promise<void> {
  const resultId = typeof job.payload.resultId === "string" ? job.payload.resultId : "";
  if (!resultId) return;
  const { data: result, error } = await db.from("style_extraction_results")
    .select("id, run_id, document_id, document_version_id, axis, repetition, status, started_at, model_id, model_parameters, input_hash")
    .eq("id", resultId)
    .maybeSingle();
  if (error) throw error;
  if (!result || result.status === "completed") return;
  const axis = result.axis as StyleAxis;
  const { data: run, error: runError } = await db.from("style_extraction_runs")
    .select("user_id, user_email, project_id")
    .eq("id", result.run_id)
    .maybeSingle();
  if (runError) throw runError;
  if (!run) return;

  const claimedAt = await claimStyleExtractionResult(db, {
    id: resultId,
    status: result.status as string,
    started_at: (result.started_at as string | null) ?? null,
  });
  if (!claimedAt) return;

  try {
    const stored = await readStoredDocumentText(db, {
      userId: run.user_id as string,
      userEmail: (run.user_email as string | null) ?? undefined,
      documentId: result.document_id as string,
      versionId: result.document_version_id as string,
    });
    if (!stored || stored.status !== "ready" || !stored.text?.trim()) {
      const { error: failureUpdateError } = await db.from("style_extraction_results").update({
        status: "failed", error_code: "source_text_unavailable", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", resultId).eq("status", "running").eq("started_at", claimedAt);
      if (failureUpdateError) throw failureUpdateError;
      return;
    }
    const actualInputHash = createHash("sha256").update(stored.text, "utf8").digest("hex");
    if (result.input_hash && result.input_hash !== actualInputHash) {
      const { error: hashFailureError } = await db.from("style_extraction_results").update({
        status: "failed", error_code: "source_hash_mismatch", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", resultId).eq("status", "running").eq("started_at", claimedAt);
      if (hashFailureError) throw hashFailureError;
      return;
    }
    let phonetic: PhoneticArtifact | undefined;
    if (PHONETIC_AXES.has(axis)) {
      phonetic = await getOrCreatePhoneticArtifact(db, {
        documentId: result.document_id as string,
        versionId: result.document_version_id as string,
        text: stored.text,
      });
      const { error: phoneticStatusError } = await db.from("style_extraction_results").update({
        phonetic_artifact_id: phonetic.id,
        phonetic_status: phonetic.status === "ready" ? "ready" : "unavailable",
        updated_at: new Date().toISOString(),
      }).eq("id", resultId).eq("status", "running").eq("started_at", claimedAt);
      if (phoneticStatusError) throw phoneticStatusError;
    }

    const projectAccess = await checkProjectAccess(
      run.project_id as string,
      run.user_id as string,
      (run.user_email as string | null) ?? undefined,
      db,
    );
    if (!projectAccess.ok || !can(projectAccess.projectRole, "content.edit")) {
      const { error: failureUpdateError } = await db.from("style_extraction_results").update({
        status: "failed", error_code: "project_access_revoked", completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", resultId).eq("status", "running").eq("started_at", claimedAt);
      if (failureUpdateError) throw failureUpdateError;
      return;
    }
    const apiKeys = await getEffectiveApiKeys(
      run.user_id as string,
      projectAccess.project.org_id,
      db,
    );
    const started = Date.now();
    const completion = await completeTextWithUsage({
      model: result.model_id as string,
      systemPrompt: STYLE_ANALYSIS_SYSTEM_PROMPT,
      user: promptForStyleAxis(
        axis,
        stored.text,
        phonetic?.status === "ready" ? compactPhoneticPromptData(phonetic.data) : undefined,
      ),
      maxTokens: AXIS_MAX_OUTPUT_TOKENS[axis],
      apiKeys,
      abortSignal: AbortSignal.timeout(180_000),
    });
    const parsed = parseAndVerifyStyleAnalysis(completion.text, stored.text, {
      documentId: result.document_id as string,
      documentVersionId: result.document_version_id as string,
      axis,
      repetition: result.repetition as number,
    });
    const { error: saveError } = await db.from("style_extraction_results").update({
      status: "completed",
      raw_result: completion.text,
      parsed_result: parsed.status === "valid" ? parsed.parsed : null,
      parse_status: parsed.status,
      parse_error_code: parsed.status === "invalid" ? parsed.errorCode : null,
      input_tokens: completion.usage.inputTokens,
      output_tokens: completion.usage.outputTokens,
      cost_usd: null,
      cost_status: "unavailable",
      duration_ms: Date.now() - started,
      phonetic_artifact_id: phonetic?.id ?? null,
      phonetic_status: !PHONETIC_AXES.has(axis)
        ? "not_required"
        : phonetic?.status === "ready" ? "ready" : "unavailable",
      error_code: null,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", resultId).eq("status", "running").eq("started_at", claimedAt);
    if (saveError) throw saveError;
    await updateRunTimestamp(db, result.run_id as string);
  } catch (error) {
    // The completion may have committed even if its response was lost; never
    // turn a persisted success back into queued work and pay for it twice.
    const { error: resetError } = await db.from("style_extraction_results").update({
      status: "queued", error_code: "analysis_retrying", duration_ms: null, updated_at: new Date().toISOString(),
    }).eq("id", resultId).eq("status", "running").eq("started_at", claimedAt);
    if (resetError) throw new AggregateError([error, resetError], "Analysis failed and its retry state could not be recorded.");
    throw error;
  }
}

export async function markStyleExtractionAnalyzeFailed(db: Db, job: DbJob): Promise<void> {
  const resultId = typeof job.payload.resultId === "string" ? job.payload.resultId : "";
  if (!resultId) return;
  const { data: result, error: readError } = await db.from("style_extraction_results")
    .select("run_id, started_at, status")
    .eq("id", resultId)
    .maybeSingle();
  if (readError) throw readError;
  if (!result || result.status === "completed" || result.status === "failed") return;
  let failureUpdate = db.from("style_extraction_results").update({
    status: "failed",
    error_code: "analysis_failed",
    duration_ms: result?.started_at ? Math.max(0, Date.now() - Date.parse(result.started_at as string)) : null,
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("id", resultId).eq("status", result.status as string);
  failureUpdate = result.started_at
    ? failureUpdate.eq("started_at", result.started_at as string)
    : failureUpdate.is("started_at", null);
  const { data: failed, error: updateError } = await failureUpdate.select("id").maybeSingle();
  if (updateError) throw updateError;
  if (failed && result.run_id) await updateRunTimestamp(db, result.run_id as string);
}
