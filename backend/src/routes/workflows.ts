import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { requireAuth } from "../middleware/auth";
import { createServerSupabase } from "../lib/supabase";
import { flowConfigWithStoredMthds, mapFlowWithPipelex, parseMthdsToFlowConfig, validateMthdsBundle } from "../lib/pipelexCanvas";
import { completeText, providerForModel, resolveModel } from "../lib/llm";
import { getUserApiKeys } from "../lib/userSettings";

function getAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}

export const workflowsRouter = Router();

type Db = ReturnType<typeof createServerSupabase>;

type WorkflowRecord = {
  id: string;
  user_id: string | null;
  is_system: boolean;
  [key: string]: unknown;
};

const PIPELEX_GENERATE_DEFAULT_MODEL = "gpt-5.5";

const CANVAS_TOOL_REGISTRY = {
  documents: {
    label: "Documents du projet",
    executable: true,
    instruction: "Use DocumentText/@documents for selected Mike project documents.",
  },
  docx: {
    label: "Generation DOCX",
    executable: true,
    instruction: "The final output may be structured as a DOCX-ready note, but do not emit a tool pipe for DOCX rendering.",
  },
  project_search: {
    label: "Recherche interne projet",
    executable: false,
    instruction: "Planned tool only. Do not emit a PipeFunc/PipeSearch for it yet; you may leave a clear placeholder in descriptions/prompts.",
  },
  web_search: {
    label: "Recherche web",
    executable: false,
    instruction: "Planned tool only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
  legifrance: {
    label: "Legifrance",
    executable: false,
    instruction: "Planned legal-source tool only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
  jurisprudence: {
    label: "Jurisprudence",
    executable: false,
    instruction: "Planned case-law tool only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
  mcp_external: {
    label: "MCP externe",
    executable: false,
    instruction: "Planned external connector only. Do not emit a PipeFunc/PipeSearch for it yet.",
  },
} as const;

type CanvasToolId = keyof typeof CANVAS_TOOL_REGISTRY;

function normalizeAllowedCanvasTools(raw: unknown): CanvasToolId[] {
  const values = Array.isArray(raw) ? raw : ["documents", "docx"];
  const allowed = new Set(Object.keys(CANVAS_TOOL_REGISTRY));
  const normalized = values
    .filter((value): value is string => typeof value === "string")
    .filter((value): value is CanvasToolId => allowed.has(value));
  return normalized.length ? Array.from(new Set(normalized)) : ["documents", "docx"];
}

function canvasToolPromptSection(toolIds: CanvasToolId[]): string {
  const selected = toolIds.map((id) => {
    const tool = CANVAS_TOOL_REGISTRY[id];
    return `- ${id} (${tool.label}) — ${tool.executable ? "executable now" : "planned only"}: ${tool.instruction}`;
  });
  const notSelected = Object.keys(CANVAS_TOOL_REGISTRY)
    .filter((id) => !toolIds.includes(id as CanvasToolId))
    .map((id) => `- ${id}`);
  return `Allowed Mike tools for this Canvas:
${selected.join("\n")}

Rules for tools:
- Do not invent tools that are not in the allowed list.
- For planned-only tools, do not emit executable PipeFunc/PipeSearch/tool pipes yet because the Mike runtime cannot execute them.
- If a planned-only tool is requested by the user, represent it as a future placeholder in descriptions/prompts, or explain through the workflow structure that it requires a later tool block.
- Tools not selected are forbidden: ${notSelected.join(", ") || "none"}.`;
}

function extractMthdsBundle(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:mthds|toml)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  if (!candidate.includes("main_pipe") || !candidate.includes("[pipe")) {
    throw new Error("The model did not return a valid MTHDS bundle.");
  }
  return candidate;
}

function hasApiKeyForModel(model: string, apiKeys: Awaited<ReturnType<typeof getUserApiKeys>>): boolean {
  const provider = providerForModel(model);
  if (provider === "claude") return !!apiKeys.claude?.trim();
  if (provider === "gemini") return !!apiKeys.gemini?.trim();
  if (provider === "openai") return !!apiKeys.openai?.trim();
  if (provider === "minimax") return !!apiKeys.minimax?.trim();
  return !!apiKeys.deepseek?.trim();
}

function providerNameForModel(model: string): string {
  const provider = providerForModel(model);
  if (provider === "claude") return "Anthropic";
  if (provider === "gemini") return "Google Gemini";
  if (provider === "openai") return "OpenAI";
  if (provider === "minimax") return "MiniMax";
  return "DeepSeek";
}

type WorkflowAccess =
  | {
      workflow: WorkflowRecord;
      allowEdit: boolean;
      isOwner: boolean;
    }
  | null;

function isFlowConfigLike(value: unknown): value is { version: 1; steps: never[]; pipelex_mthds?: string } {
  return !!value && typeof value === "object" && !Array.isArray(value) && (value as { version?: unknown }).version === 1 && Array.isArray((value as { steps?: unknown }).steps);
}

function withWorkflowAccess<T extends Record<string, unknown>>(
  workflow: T,
  access: { allowEdit: boolean; isOwner: boolean; sharedByName?: string | null },
) {
  return {
    ...workflow,
    allow_edit: access.allowEdit,
    is_owner: access.isOwner,
    shared_by_name: access.sharedByName ?? null,
  };
}

async function resolveWorkflowAccess(
  workflowId: string,
  userId: string,
  userEmail: string | null | undefined,
  db: Db,
): Promise<WorkflowAccess> {
  const { data: workflow } = await db
    .from("workflows")
    .select("*")
    .eq("id", workflowId)
    .single();
  if (!workflow) return null;
  const workflowRecord = workflow as WorkflowRecord;
  if (workflowRecord.user_id === userId) {
    return { workflow: workflowRecord, allowEdit: true, isOwner: true };
  }

  const normalizedUserEmail = (userEmail ?? "").trim().toLowerCase();
  if (!normalizedUserEmail) return null;

  const { data: share } = await db
    .from("workflow_shares")
    .select("allow_edit")
    .eq("workflow_id", workflowId)
    .eq("shared_with_email", normalizedUserEmail)
    .maybeSingle();
  if (!share) return null;

  return { workflow: workflowRecord, allowEdit: !!share.allow_edit, isOwner: false };
}

// GET /workflows
workflowsRouter.get("/", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string;
  const { type } = req.query as { type?: string };
  const db = createServerSupabase();

  // Own workflows
  let ownQuery = db
    .from("workflows")
    .select("*")
    .eq("user_id", userId)
    .eq("is_system", false)
    .order("created_at", { ascending: false });
  if (type) ownQuery = ownQuery.eq("type", type);
  const { data: own, error: ownErr } = await ownQuery;
  if (ownErr) return void res.status(500).json({ detail: ownErr.message });

  // Shared workflows (where the current user's email appears in workflow_shares)
  const normalizedUserEmail = userEmail.trim().toLowerCase();
  const { data: shares } = await db
    .from("workflow_shares")
    .select("workflow_id, shared_by_user_id, allow_edit")
    .eq("shared_with_email", normalizedUserEmail);

  let sharedWorkflows: Record<string, unknown>[] = [];
  if (shares && shares.length > 0) {
    const sharedIds = shares.map((s) => s.workflow_id);
    let sharedQuery = db.from("workflows").select("*").in("id", sharedIds);
    if (type) sharedQuery = sharedQuery.eq("type", type);
    const { data: wfs } = await sharedQuery;

    if (wfs && wfs.length > 0) {
      // Fetch sharer profiles
      const sharerIds = [...new Set(shares.map((s) => s.shared_by_user_id).filter(Boolean))];
      const { data: profiles } = sharerIds.length > 0
        ? await db.from("user_profiles").select("user_id, display_name").in("user_id", sharerIds)
        : { data: [] };

      // Fetch sharer emails via admin client
      const admin = getAdminClient();
      const { data: authData } = await admin.auth.admin.listUsers({ perPage: 1000 });
      const authUsers = authData?.users ?? [];

      sharedWorkflows = wfs.map((wf) => {
        const share = shares.find((s) => s.workflow_id === wf.id);
        const sharerId = share?.shared_by_user_id;
        const profile = profiles?.find((p) => p.user_id === sharerId);
        const authUser = authUsers.find((u) => u.id === sharerId);
        const shared_by_name = profile?.display_name || authUser?.email || null;
        return withWorkflowAccess(wf, {
          allowEdit: !!share?.allow_edit,
          isOwner: false,
          sharedByName: shared_by_name,
        });
      });
    }
  }

  const ownWithFlag = (own ?? []).map((wf) =>
    withWorkflowAccess(wf, { allowEdit: true, isOwner: true }),
  );
  res.json([...ownWithFlag, ...sharedWorkflows]);
});

// POST /workflows
workflowsRouter.post("/", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { title, type, prompt_md, columns_config, flow_config, practice } = req.body as {
    title: string;
    type: string;
    prompt_md?: string;
    columns_config?: unknown;
    flow_config?: unknown;
    practice?: string | null;
  };
  if (!title?.trim())
    return void res.status(400).json({ detail: "title is required" });
  if (!["assistant", "tabular", "flow"].includes(type))
    return void res
      .status(400)
      .json({ detail: "type must be 'assistant', 'tabular', or 'flow'" });

  const db = createServerSupabase();
  const { data, error } = await db
    .from("workflows")
    .insert({
      user_id: userId,
      title: title.trim(),
      type,
      prompt_md: prompt_md ?? null,
      columns_config: columns_config ?? null,
      flow_config: flow_config ?? null,
      practice: practice ?? null,
      is_system: false,
    })
    .select("*")
    .single();
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(201).json(data);
});

// GET /workflows/canvas-tools
workflowsRouter.get("/canvas-tools", requireAuth, async (_req, res) => {
  res.json(
    Object.entries(CANVAS_TOOL_REGISTRY).map(([id, tool]) => ({
      id,
      label: tool.label,
      executable: tool.executable,
      instruction: tool.instruction,
    })),
  );
});

async function handleWorkflowUpdate(req: import("express").Request, res: import("express").Response) {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { workflowId } = req.params;
  const updates: Record<string, unknown> = {};
  if (req.body.title != null) updates.title = req.body.title;
  if (req.body.prompt_md != null) updates.prompt_md = req.body.prompt_md;
  if (req.body.columns_config != null)
    updates.columns_config = req.body.columns_config;
  if (req.body.flow_config != null) updates.flow_config = req.body.flow_config;
  if ("practice" in req.body) updates.practice = req.body.practice ?? null;

  const db = createServerSupabase();
  const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
  if (!access || access.workflow.is_system || !access.allowEdit) {
    return void res
      .status(404)
      .json({ detail: "Workflow not found or not editable" });
  }
  if (updates.flow_config != null && access.workflow.type === "flow" && isFlowConfigLike(updates.flow_config)) {
    updates.flow_config = flowConfigWithStoredMthds(
      updates.flow_config,
      typeof updates.title === "string"
        ? updates.title
        : typeof access.workflow.title === "string"
          ? access.workflow.title
          : "Mike Canvas Pipelex Workflow",
    );
  }
  const { data, error } = await db
    .from("workflows")
    .update(updates)
    .eq("id", workflowId)
    .eq("is_system", false)
    .select("*")
    .single();
  if (error || !data)
    return void res
      .status(404)
      .json({ detail: "Workflow not found or not editable" });
  res.json(
    withWorkflowAccess(data, {
      allowEdit: access.allowEdit,
      isOwner: access.isOwner,
    }),
  );
}

// PUT /workflows/:workflowId
workflowsRouter.put("/:workflowId", requireAuth, handleWorkflowUpdate);

// PATCH /workflows/:workflowId
workflowsRouter.patch("/:workflowId", requireAuth, handleWorkflowUpdate);

// DELETE /workflows/:workflowId
workflowsRouter.delete("/:workflowId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const db = createServerSupabase();
  const { error } = await db
    .from("workflows")
    .delete()
    .eq("id", workflowId)
    .eq("user_id", userId)
    .eq("is_system", false);
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(204).send();
});

// POST /workflows/:workflowId/pipelex-map
workflowsRouter.post("/:workflowId/pipelex-map", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access) return void res.status(404).json({ detail: "Workflow not found" });
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const flowConfig = req.body?.flow_config ?? access.workflow.flow_config;
    if (!flowConfig || typeof flowConfig !== "object") {
      return void res.status(400).json({ detail: "flow_config is required" });
    }

    console.info("[workflows] pipelex_map_requested", {
      workflow_id: workflowId,
      user_id: userId,
      uses_body_flow_config: !!req.body?.flow_config,
    });

    const result = await mapFlowWithPipelex({
      flow: flowConfig as { version: 1; steps: never[] },
      title: typeof access.workflow.title === "string" ? access.workflow.title : "Mike Canvas Pipelex Map",
    });
    res.json(result);
  } catch (error) {
    console.error("[workflows] pipelex_map_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/:workflowId/pipelex-generate
workflowsRouter.post("/:workflowId/pipelex-generate", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const { prompt, model, allowed_tools } = req.body as { prompt?: string; model?: string; allowed_tools?: unknown };
    if (!prompt?.trim()) return void res.status(400).json({ detail: "prompt is required" });

    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access || !access.allowEdit) {
      return void res.status(404).json({ detail: "Workflow not found or not editable" });
    }
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const selectedModel = resolveModel(model, PIPELEX_GENERATE_DEFAULT_MODEL);
    const apiKeys = await getUserApiKeys(userId, db);
    if (!hasApiKeyForModel(selectedModel, apiKeys)) {
      return void res.status(400).json({
        detail: `Workflow creator uses ${selectedModel}. Configure a ${providerNameForModel(selectedModel)} API key in Mike settings first.`,
      });
    }

    console.info("[workflows] pipelex_generate_requested", {
      workflow_id: workflowId,
      user_id: userId,
      model: selectedModel,
      prompt_length: prompt.length,
    });
    const allowedToolIds = normalizeAllowedCanvasTools(allowed_tools);
    const allowedToolsPrompt = canvasToolPromptSection(allowedToolIds);

    const systemPrompt = `You generate Pipelex MTHDS bundles for Mike Canvas.
Return only a raw .mthds/TOML bundle, no markdown and no JSON.

${allowedToolsPrompt}

Required shape:
- domain must be "mike_canvas".
- define [concept] with DocumentText, UserSelection, CanvasResult.
- main_pipe must point to the actual Pipelex entry pipe.
- Use PipeLLM for AI work.
- Use PipeSequence for multi-step chains.
- Use PipeCondition for user-choice routing.
- Use PipeParallel when several independent analyses can run from the same compact input, then synthesize after the parallel block.
- Use model = "$writing-factual-cheap" inside PipeLLM pipes.
- Inputs should use DocumentText for documents and UserSelection for a user choice.
- Prompt variables must use Pipelex @variable references, for example @documents, @analyse, @facts.

Rules:
- For legal document workflows, include documents input unless the user explicitly asks for no document.
- For substantive legal workflows, prefer real decomposition: extract facts first, then analyze risks/clauses, then synthesize.
- Optimize context aggressively: do not pass the full DocumentText into every later PipeLLM by default.
- Prefer a "source condensation" pattern: one or more early extraction pipes read @documents and produce compact, quoted, reusable outputs such as facts, clause_map, risk_evidence, or obligations.
- Later analysis/synthesis pipes should consume those compact outputs instead of @documents whenever possible.
- Only a pipe that genuinely needs to inspect the original full contract should declare documents = "DocumentText" and include @documents in its prompt.
- If later steps need textual support, make the extraction step carry short clause excerpts/references so the later steps can work without the full contract.
- If there are choices, make the main pipe a PipeCondition whose outcomes route to PipeLLM or PipeSequence pipes.
- If there is a linear multi-step process, make the main pipe a PipeSequence.
- If three analyses are independent, put them inside a PipeParallel with branches = [{ pipe = "...", result = "..." }], add_each_output = true, then add a later synthesis PipeLLM that consumes those branch results.
- In PipeSequence, give each step a result name that later prompts can reference as an input.
- For later PipeLLM pipes in a legal sequence, add only the previous sequence results that the prompt explicitly uses.
- Use stable ASCII pipe ids.
- Prefer French descriptions/prompts when the user's prompt is French.
- Do not invent Mike JSON, UI node types, unavailable tools, or unsupported Pipelex pipe types.

Minimal valid sequence pattern:
domain      = "mike_canvas"
description = "Contract analysis"
main_pipe   = "main_sequence"

[concept]
DocumentText  = "Plain text extracted from one or more Mike documents"
UserSelection = "A user selection captured before workflow execution"
CanvasResult  = "The final text result produced by a Canvas prompt"

[pipe]

[pipe.main_sequence]
type        = "PipeSequence"
description = "Run the analysis chain"
inputs      = { documents = "DocumentText" }
output      = "CanvasResult"
steps       = [
  { pipe = "prompt_facts", result = "facts_with_quotes" },
  { pipe = "prompt_final", result = "final_analysis" },
]

[pipe.prompt_facts]
type = "PipeLLM"
description = "Extract facts"
inputs = { documents = "DocumentText" }
output = "CanvasResult"
model = "$writing-factual-cheap"
prompt = """
Extract the key facts, obligations, deadlines, monetary terms, sensitive clauses,
and short supporting excerpts from:

@documents
"""

[pipe.prompt_final]
type = "PipeLLM"
description = "Final analysis"
inputs = { facts_with_quotes = "CanvasResult" }
output = "CanvasResult"
model = "$writing-factual-cheap"
prompt = """
Use only the extracted facts and supporting excerpts below:

@facts_with_quotes

Produce the final analysis.
"""`;

    const raw = await completeText({
      model: selectedModel,
      systemPrompt,
      user: `User Canvas request:\n${prompt.trim()}\n\n${allowedToolsPrompt}`,
      maxTokens: 3500,
      apiKeys,
    });
    const method = extractMthdsBundle(raw);
    const mapped = await validateMthdsBundle({ method });
    if (!mapped.ok) {
      return void res.status(422).json({
        detail: mapped.error ?? "Generated Pipelex bundle failed validation.",
        pipelex: mapped,
      });
    }
    const parsed = parseMthdsToFlowConfig(method);
    await db
      .from("workflows")
      .update({ flow_config: parsed })
      .eq("id", workflowId)
      .eq("is_system", false);

    res.json({
      flow_config: parsed,
      pipelex: mapped,
    });
  } catch (error) {
    console.error("[workflows] pipelex_generate_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// POST /workflows/:workflowId/pipelex-edit
workflowsRouter.post("/:workflowId/pipelex-edit", requireAuth, async (req, res) => {
  try {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { workflowId } = req.params;
    const { instruction, flow_config, method: providedMethod, model, preview_only, allowed_tools } = req.body as {
      instruction?: string;
      flow_config?: unknown;
      method?: string;
      model?: string;
      preview_only?: boolean;
      allowed_tools?: unknown;
    };
    if (!instruction?.trim() && !providedMethod?.trim()) {
      return void res.status(400).json({ detail: "instruction or method is required" });
    }

    const db = createServerSupabase();
    const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
    if (!access || !access.allowEdit) {
      return void res.status(404).json({ detail: "Workflow not found or not editable" });
    }
    if (access.workflow.type !== "flow") {
      return void res.status(400).json({ detail: "Workflow is not a flow workflow" });
    }

    const flowConfig = (flow_config ?? access.workflow.flow_config) as { version: 1; steps: never[]; pipelex_mthds?: string };
    if (!isFlowConfigLike(flowConfig)) return void res.status(400).json({ detail: "Valid flow_config is required" });
    const currentMethod = flowConfig.pipelex_mthds?.trim() || flowConfigWithStoredMthds(flowConfig, typeof access.workflow.title === "string" ? access.workflow.title : "Mike Canvas").pipelex_mthds;
    if (!currentMethod?.trim()) return void res.status(400).json({ detail: "No current MTHDS bundle could be built." });

    if (providedMethod?.trim()) {
      const method = extractMthdsBundle(providedMethod);
      const mapped = await validateMthdsBundle({ method });
      if (!mapped.ok) {
        return void res.status(422).json({
          detail: mapped.error ?? "Edited Pipelex bundle failed validation.",
          pipelex: mapped,
        });
      }
      const parsed = parseMthdsToFlowConfig(method);
      if (preview_only !== true) {
        await db
          .from("workflows")
          .update({ flow_config: parsed })
          .eq("id", workflowId)
          .eq("is_system", false);
      }
      return void res.json({
        flow_config: parsed,
        current_method: currentMethod,
        pipelex: mapped,
      });
    }

    const selectedModel = resolveModel(model, PIPELEX_GENERATE_DEFAULT_MODEL);
    const apiKeys = await getUserApiKeys(userId, db);
    if (!hasApiKeyForModel(selectedModel, apiKeys)) {
      return void res.status(400).json({
        detail: `Pipelex editor uses ${selectedModel}. Configure a ${providerNameForModel(selectedModel)} API key in Mike settings first.`,
      });
    }

    console.info("[workflows] pipelex_edit_requested", {
      workflow_id: workflowId,
      user_id: userId,
      model: selectedModel,
      instruction_length: instruction?.length ?? 0,
      preview_only: preview_only === true,
    });
    const allowedToolIds = normalizeAllowedCanvasTools(allowed_tools);
    const allowedToolsPrompt = canvasToolPromptSection(allowedToolIds);

    const systemPrompt = `You edit Pipelex MTHDS bundles for Mike Canvas.
Return only the complete updated raw .mthds/TOML bundle, no markdown and no JSON.

${allowedToolsPrompt}

Constraints:
- Preserve domain = "mike_canvas" and the required concepts DocumentText, UserSelection, CanvasResult.
- Keep valid Pipelex syntax.
- Use PipeLLM, PipeSequence, PipeCondition, and PipeParallel only.
- Use model = "$writing-factual-cheap" inside PipeLLM pipes.
- Keep stable ASCII pipe ids unless renaming is necessary.
- If adding independent analyses, prefer PipeParallel with add_each_output = true and branches = [...].
- Preserve useful existing prompts and only change what the instruction asks for.
- Do not add unavailable tool pipes or tools that are not allowed.
- The output must be a full bundle, not a patch.`;

    const userPrompt = `Current MTHDS bundle:

${currentMethod}

Modification instruction:
${instruction?.trim() ?? ""}

${allowedToolsPrompt}`;

    const raw = await completeText({
      model: selectedModel,
      systemPrompt,
      user: userPrompt,
      maxTokens: 4500,
      apiKeys,
    });
    const method = extractMthdsBundle(raw);
    const mapped = await validateMthdsBundle({ method });
    if (!mapped.ok) {
      return void res.status(422).json({
        detail: mapped.error ?? "Edited Pipelex bundle failed validation.",
        pipelex: mapped,
      });
    }
    const parsed = parseMthdsToFlowConfig(method);
    if (preview_only !== true) {
      await db
        .from("workflows")
        .update({ flow_config: parsed })
        .eq("id", workflowId)
        .eq("is_system", false);
    }

    res.json({
      flow_config: parsed,
      current_method: currentMethod,
      pipelex: mapped,
    });
  } catch (error) {
    console.error("[workflows] pipelex_edit_failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({ detail: error instanceof Error ? error.message : String(error) });
  }
});

// GET /workflows/hidden
workflowsRouter.get("/hidden", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const db = createServerSupabase();
  const { data, error } = await db
    .from("hidden_workflows")
    .select("workflow_id")
    .eq("user_id", userId);
  if (error) return void res.status(500).json({ detail: error.message });
  res.json((data ?? []).map((r) => r.workflow_id));
});

// POST /workflows/hidden
workflowsRouter.post("/hidden", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflow_id } = req.body as { workflow_id: string };
  if (!workflow_id?.trim())
    return void res.status(400).json({ detail: "workflow_id is required" });
  const db = createServerSupabase();
  const { error } = await db
    .from("hidden_workflows")
    .upsert({ user_id: userId, workflow_id }, { onConflict: "user_id,workflow_id" });
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(204).send();
});

// DELETE /workflows/hidden/:workflowId
workflowsRouter.delete("/hidden/:workflowId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const db = createServerSupabase();
  const { error } = await db
    .from("hidden_workflows")
    .delete()
    .eq("user_id", userId)
    .eq("workflow_id", workflowId);
  if (error) return void res.status(500).json({ detail: error.message });
  res.status(204).send();
});

// GET /workflows/:workflowId
workflowsRouter.get("/:workflowId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { workflowId } = req.params;
  const db = createServerSupabase();
  const access = await resolveWorkflowAccess(workflowId, userId, userEmail, db);
  if (!access)
    return void res.status(404).json({ detail: "Workflow not found" });
  res.json(
    withWorkflowAccess(access.workflow, {
      allowEdit: access.allowEdit,
      isOwner: access.isOwner,
    }),
  );
});

// GET /workflows/:workflowId/shares
workflowsRouter.get("/:workflowId/shares", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const db = createServerSupabase();

  const { data: wf } = await db
    .from("workflows")
    .select("id")
    .eq("id", workflowId)
    .eq("user_id", userId)
    .eq("is_system", false)
    .single();
  if (!wf) return void res.status(404).json({ detail: "Workflow not found or not editable" });

  const { data: shares, error } = await db
    .from("workflow_shares")
    .select("id, shared_with_email, allow_edit, created_at")
    .eq("workflow_id", workflowId)
    .order("created_at", { ascending: true });
  if (error) return void res.status(500).json({ detail: error.message });

  res.json(shares ?? []);
});

// DELETE /workflows/:workflowId/shares/:shareId
workflowsRouter.delete("/:workflowId/shares/:shareId", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId, shareId } = req.params;
  const db = createServerSupabase();

  const { data: wf } = await db
    .from("workflows")
    .select("id")
    .eq("id", workflowId)
    .eq("user_id", userId)
    .single();
  if (!wf) return void res.status(404).json({ detail: "Workflow not found" });

  await db.from("workflow_shares").delete().eq("id", shareId).eq("workflow_id", workflowId);
  res.status(204).send();
});

// POST /workflows/:workflowId/share
workflowsRouter.post("/:workflowId/share", requireAuth, async (req, res) => {
  const userId = res.locals.userId as string;
  const { workflowId } = req.params;
  const { emails, allow_edit } = req.body as { emails: string[]; allow_edit: boolean };

  if (!emails?.length) return void res.status(400).json({ detail: "emails is required" });

  const db = createServerSupabase();
  // Verify ownership
  const { data: wf } = await db
    .from("workflows")
    .select("id")
    .eq("id", workflowId)
    .eq("user_id", userId)
    .eq("is_system", false)
    .single();
  if (!wf) return void res.status(404).json({ detail: "Workflow not found or not editable" });

  const rows = emails.map((email: string) => ({
    workflow_id: workflowId,
    shared_by_user_id: userId,
    shared_with_email: email.trim().toLowerCase(),
    allow_edit: allow_edit ?? false,
  }));
  // Upsert on (workflow_id, shared_with_email) so re-sharing to the same
  // person updates the existing row instead of stacking duplicates.
  const { error } = await db
    .from("workflow_shares")
    .upsert(rows, { onConflict: "workflow_id,shared_with_email" });
  if (error) return void res.status(500).json({ detail: error.message });

  res.status(204).send();
});
