import { Router } from "express";
import { createClient } from "@supabase/supabase-js";
import { requireAuth } from "../middleware/auth";
import { createServerSupabase } from "../lib/supabase";
import { mapFlowWithPipelex } from "../lib/pipelexCanvas";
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

type GeneratedFlowConfig = {
  version: 1;
  steps: unknown[];
};

const PIPELEX_GENERATE_DEFAULT_MODEL = "gpt-5.5";

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The model did not return a JSON object.");
  return JSON.parse(candidate.slice(start, end + 1));
}

function assertGeneratedFlowConfig(value: unknown): asserts value is GeneratedFlowConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Generated workflow must be an object.");
  }
  const flow = value as Record<string, unknown>;
  if (flow.version !== 1 || !Array.isArray(flow.steps) || flow.steps.length === 0) {
    throw new Error("Generated workflow must include version: 1 and a non-empty steps array.");
  }
  const ids = new Set<string>();
  for (const [index, step] of flow.steps.entries()) {
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      throw new Error(`Generated step ${index + 1} must be an object.`);
    }
    const record = step as Record<string, unknown>;
    if (typeof record.id !== "string" || !record.id.trim()) {
      throw new Error(`Generated step ${index + 1} is missing id.`);
    }
    if (ids.has(record.id)) throw new Error(`Duplicate generated step id: ${record.id}`);
    ids.add(record.id);
    if (!["documents", "selection", "condition", "switch", "prompt", "response", "note"].includes(String(record.type))) {
      throw new Error(`Unsupported generated step type: ${String(record.type)}`);
    }
  }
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
    const { prompt, model } = req.body as { prompt?: string; model?: string };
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

    const systemPrompt = `You generate Mike Canvas workflows as strict JSON.
Return only JSON, no markdown.
Schema:
{
  "version": 1,
  "steps": [
    {"id":"documents_1","type":"documents","title":"Documents","next_step_id":"...","config":{"subtitle":"..."}},
    {"id":"selection_1","type":"selection","title":"...","next_step_id":"...","config":{"prompt":"...","choices":["..."],"var":"analyse"}},
    {"id":"switch_1","type":"switch","title":"...","config":{"var":"analyse","cases":[{"value":"...","step_id":"prompt_..."}],"default_step_id":"prompt_..."}},
    {"id":"prompt_1","type":"prompt","title":"...","next_step_id":"response_1","config":{"prompt_md":"Use {{documents}} and any variables such as {{analyse}}.","output_var":"result","model":"gpt-5.5"}},
    {"id":"response_1","type":"response","title":"Response","config":{"source_var":"result"}}
  ]
}
Rules:
- Use stable ASCII ids with prefixes: documents_, selection_, switch_, condition_, prompt_, response_.
- Include a documents step unless the user explicitly asks for a workflow without documents.
- Use switch for multiple user choices.
- Every prompt must include an output_var.
- Every response must point to a source_var from a prompt.
- Use {{documents}} when document text is needed.
- Prefer French titles/prompts if the user's prompt is French.
- Do not invent unsupported step types.`;

    const raw = await completeText({
      model: selectedModel,
      systemPrompt,
      user: prompt.trim(),
      maxTokens: 3500,
      apiKeys,
    });
    const parsed = extractJsonObject(raw);
    assertGeneratedFlowConfig(parsed);

    const mapped = await mapFlowWithPipelex({
      flow: parsed as { version: 1; steps: never[] },
      title: typeof access.workflow.title === "string" ? access.workflow.title : "Generated Pipelex Canvas",
    });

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
