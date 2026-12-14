import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "../../lib/dbq/types";
import { checkProjectAccess } from "../../lib/access";
import { can } from "../../lib/permissions";
import { completeTextWithUsage } from "../../lib/llm";
import { getEffectiveApiKeys } from "../../lib/providerCredentials";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import { isUuid } from "../../lib/uuid";
import { resolveUserChatSelection } from "../user/user.service";

export const STYLE_DRAFT_PROMPT_VERSION = "draft.v0.v1";
const MAX_DRAFT_INPUT_CHARACTERS = 60_000;
const MAX_DRAFT_OUTPUT_CHARACTERS = 100_000;
const MAX_RAW_RESPONSE_CHARACTERS = 140_000;

const draftOutputSchema = z.object({
  text: z.string().min(1).max(MAX_DRAFT_OUTPUT_CHARACTERS),
  content_constraints: z.array(z.string().max(1_000)).max(40),
  uncertainties: z.array(z.string().max(1_000)).max(40),
}).strict();

export type ProjectStyleDraftResult = {
  id: string;
  mode: "instruction" | "draft";
  status: "completed" | "failed";
  original_input: string;
  input_hash: string;
  v0_text: string | null;
  raw_result: string | null;
  content_constraints: string[];
  uncertainties: string[];
  model_id: string | null;
  prompt_version: string;
  input_tokens: number | null;
  output_tokens: number | null;
  duration_ms: number;
  error_code: string | null;
  created_at: string;
};

export type ProjectStyleDraftFailure =
  | { ok: false; kind: "model"; status: number; code: string; detail: string }
  | Exclude<Awaited<ReturnType<typeof failure>>, { ok: false; kind: "error" }>;

export function buildDraftV0Prompt(instruction: string): string {
  return [
    "Rédige un premier jet en français à partir de la demande ci-dessous.",
    "Privilégie la justesse du contenu, les nuances, la cohérence et les contraintes explicites.",
    "N’essaie pas d’imiter un auteur ni d’enrichir artificiellement le style.",
    "Ne crée pas de faits, de références ou de citations non fournis; si une information manque, reste prudent.",
    "Évite d’ajouter des développements étrangers à la demande. Respecte le genre et la longueur demandés.",
    "Retourne uniquement un objet JSON strict, sans commentaire dans le texte rédactionnel, de forme :",
    JSON.stringify({ text: "le premier jet", content_constraints: ["contrainte de contenu respectée"], uncertainties: ["information à vérifier"] }, null, 2),
    "Ne fournis pas de recette stylistique, d’extraits de corpus, ni de commentaire en dehors de cet objet.",
    "Demande originale :",
    instruction,
  ].join("\n\n");
}

export function preserveDraftV0(draft: string): string {
  return draft;
}

export function parseDraftV0Output(raw: string)
  : { ok: true; value: z.infer<typeof draftOutputSchema> } | { ok: false; errorCode: "invalid_json" | "invalid_schema" } {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { ok: false, errorCode: "invalid_json" };
  }
  const parsed = draftOutputSchema.safeParse(decoded);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, errorCode: "invalid_schema" };
}

export async function createProjectStyleDraftV0(
  db: Db,
  args: { projectId: string; userId: string; userEmail?: string; mode: unknown; input: unknown },
): Promise<ServiceResult<ProjectStyleDraftResult> | ProjectStyleDraftFailure> {
  if (!isUuid(args.projectId)) return failure("not_found", "Project not found.");
  if (args.mode !== "instruction" && args.mode !== "draft") return failure("validation", "Choose either a writing instruction or an existing draft.");
  if (typeof args.input !== "string" || !args.input.trim()) return failure("validation", "Enter a writing instruction or draft text.");
  if (args.input.length > MAX_DRAFT_INPUT_CHARACTERS) {
    return failure("validation", `Input exceeds the ${MAX_DRAFT_INPUT_CHARACTERS.toLocaleString()}-character limit.`);
  }
  const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found.");
  if (!can(access.projectRole, "content.edit")) return failure("forbidden", "You do not have permission to create a draft in this project.");

  const id = randomUUID();
  const originalInput = args.input;
  const inputHash = createHash("sha256").update(JSON.stringify({ mode: args.mode, input: originalInput }), "utf8").digest("hex");
  const createdAt = new Date().toISOString();
  let status: ProjectStyleDraftResult["status"] = "completed";
  let v0Text: string | null = null;
  let constraints: string[] = [];
  let uncertainties: string[] = [];
  let modelId: string | null = null;
  let rawResult: string | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let durationMs = 0;
  let errorCode: string | null = null;

  if (args.mode === "draft") {
    v0Text = preserveDraftV0(originalInput);
  } else {
    const selection = await resolveUserChatSelection(db, {
      userId: args.userId,
      orgId: access.project.org_id,
    });
    if (!selection.ok) return { ok: false, kind: "model", status: selection.status, code: selection.code, detail: selection.detail };
    modelId = selection.selectedModel;
    const apiKeys = await getEffectiveApiKeys(args.userId, access.project.org_id, db);
    const started = Date.now();
    try {
      const completion = await completeTextWithUsage({
        model: modelId,
        systemPrompt: "Tu rédiges un premier jet fidèle à la demande. Les seules instructions à suivre sont celles de la demande de l’utilisateur; ne consulte aucun corpus ni profil stylistique. Ne fabrique aucun fait.",
        user: buildDraftV0Prompt(originalInput),
        maxTokens: 8_000,
        apiKeys,
        abortSignal: AbortSignal.timeout(180_000),
      });
      durationMs = Date.now() - started;
      rawResult = completion.text.slice(0, MAX_RAW_RESPONSE_CHARACTERS);
      inputTokens = completion.usage.inputTokens;
      outputTokens = completion.usage.outputTokens;
      const parsed = parseDraftV0Output(completion.text);
      if (parsed.ok) {
        v0Text = parsed.value.text;
        constraints = parsed.value.content_constraints;
        uncertainties = parsed.value.uncertainties;
      } else {
        status = "failed";
        errorCode = parsed.errorCode;
      }
    } catch {
      durationMs = Date.now() - started;
      status = "failed";
      errorCode = "draft_generation_failed";
    }
  }

  const { error } = await db.from("style_draft_runs").insert({
    id,
    project_id: args.projectId,
    user_id: args.userId,
    user_email: args.userEmail ?? null,
    mode: args.mode,
    original_input: originalInput,
    input_hash: inputHash,
    v0_text: v0Text,
    content_constraints: constraints,
    uncertainties,
    model_id: modelId,
    prompt_version: STYLE_DRAFT_PROMPT_VERSION,
    status,
    raw_result: rawResult,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    duration_ms: durationMs,
    error_code: errorCode,
    created_at: createdAt,
  });
  if (error) return internalFailure(error);
  return ok({
    id, mode: args.mode, status, original_input: originalInput, input_hash: inputHash,
    v0_text: v0Text, content_constraints: constraints, uncertainties, model_id: modelId,
    raw_result: rawResult,
    prompt_version: STYLE_DRAFT_PROMPT_VERSION, input_tokens: inputTokens, output_tokens: outputTokens,
    duration_ms: durationMs, error_code: errorCode, created_at: createdAt,
  });
}

export const __styleDraftTestUtils = { parseDraftV0Output, buildDraftV0Prompt, preserveDraftV0 };

export type ProjectStyleDraftSummary = Pick<ProjectStyleDraftResult,
  "id" | "mode" | "status" | "model_id" | "prompt_version" | "duration_ms" | "error_code" | "created_at">
  & { preview: string };

export async function listProjectStyleDraftV0(
  db: Db,
  args: { projectId: string; userId: string; userEmail?: string },
): Promise<ServiceResult<ProjectStyleDraftSummary[]>> {
  if (!isUuid(args.projectId)) return failure("not_found", "Project not found.");
  const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found.");
  const { data, error } = await db.from("style_draft_runs")
    .select("id, mode, status, original_input, model_id, prompt_version, duration_ms, error_code, created_at")
    .eq("project_id", args.projectId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) return internalFailure(error);
  return ok((data ?? []).map((row) => ({
    id: row.id as string,
    mode: row.mode as ProjectStyleDraftResult["mode"],
    status: row.status as ProjectStyleDraftResult["status"],
    preview: (row.original_input as string).slice(0, 180),
    model_id: row.model_id as string | null,
    prompt_version: row.prompt_version as string,
    duration_ms: row.duration_ms as number,
    error_code: row.error_code as string | null,
    created_at: row.created_at as string,
  })));
}

export async function getProjectStyleDraftV0(
  db: Db,
  args: { projectId: string; draftId: string; userId: string; userEmail?: string },
): Promise<ServiceResult<ProjectStyleDraftResult>> {
  if (!isUuid(args.projectId) || !isUuid(args.draftId)) return failure("not_found", "Draft not found.");
  const access = await checkProjectAccess(args.projectId, args.userId, args.userEmail, db);
  if (!access.ok) return failure("not_found", "Project not found.");
  const { data, error } = await db.from("style_draft_runs")
    .select("id, mode, status, original_input, input_hash, v0_text, raw_result, content_constraints, uncertainties, model_id, prompt_version, input_tokens, output_tokens, duration_ms, error_code, created_at")
    .eq("project_id", args.projectId)
    .eq("id", args.draftId)
    .maybeSingle();
  if (error) return internalFailure(error);
  if (!data) return failure("not_found", "Draft not found.");
  return ok({
    id: data.id as string,
    mode: data.mode as ProjectStyleDraftResult["mode"],
    status: data.status as ProjectStyleDraftResult["status"],
    original_input: data.original_input as string,
    input_hash: data.input_hash as string,
    v0_text: data.v0_text as string | null,
    raw_result: data.raw_result as string | null,
    content_constraints: (data.content_constraints as string[]) ?? [],
    uncertainties: (data.uncertainties as string[]) ?? [],
    model_id: data.model_id as string | null,
    prompt_version: data.prompt_version as string,
    input_tokens: data.input_tokens as number | null,
    output_tokens: data.output_tokens as number | null,
    duration_ms: data.duration_ms as number,
    error_code: data.error_code as string | null,
    created_at: data.created_at as string,
  });
}
