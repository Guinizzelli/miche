import { Router } from "express";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { requireAuth } from "../../middleware/auth";
import { createServerSupabase, type Db } from "../../lib/supabase";
import { checkWorkflowAccess, getOrgRole, parseContentVisibility } from "../../lib/access";
import { isPersonalOrg } from "../../lib/personalOrgs";
import { can } from "../../lib/permissions";
import { mapFlowWithPipelex, flowConfigWithStoredMthds, parseMthdsToFlowConfig, validateMthdsBundle } from "../../lib/pipelexCanvas";
import { builtInModelIds, completeText, resolveModel } from "../../lib/llm";
import { hasApiKeyForModel } from "../../lib/modelSelection";
import { getUserApiKeys } from "../../lib/providerCredentials";
import { loadHtmlTemplateDocument } from "../../lib/htmlTemplates";
import { htmlToPngBuffer } from "../../lib/htmlPdf";
import { loadDocxAnalysisTemplate, templateInstructionForPipelex } from "./docxAnalysisTemplates";

type PipelexFlow = Parameters<typeof flowConfigWithStoredMthds>[0];
type FlowConfig = {
  version: 1;
  steps: Array<{ id: string; type: string; [key: string]: unknown }>;
  pipelex_mthds?: string;
  html_template_zone_mapping?: Record<string, { role?: string; format?: string; instruction?: string; disabled?: boolean }>;
  [key: string]: unknown;
};

export function parseFlowConfig(value: unknown): FlowConfig | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const flow = value as Record<string, unknown>;
  if (flow.version !== 1 || !Array.isArray(flow.steps) || flow.steps.length > 200) return null;
  const ids = new Set<string>();
  const allowedTypes = new Set(["documents", "note", "selection", "condition", "switch", "parallel", "prompt", "response"]);
  for (const rawStep of flow.steps) {
    if (!rawStep || typeof rawStep !== "object" || Array.isArray(rawStep)) return null;
    const step = rawStep as Record<string, unknown>;
    if (typeof step.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(step.id) || ids.has(step.id)) return null;
    if (typeof step.type !== "string" || !allowedTypes.has(step.type)) return null;
    ids.add(step.id);
  }
  if (typeof flow.pipelex_mthds === "string" && flow.pipelex_mthds.length > 300_000) return null;
  return value as FlowConfig;
}

function storeMethodWhenRunnable(flow: FlowConfig, title: string): FlowConfig {
  if (!flow.steps.some((step) => step.type === "prompt")) return flow;
  return flowConfigWithStoredMthds(flow as unknown as PipelexFlow, title) as unknown as FlowConfig;
}

async function getCanvasWorkflow(db: Db, workflowId: string, userId: string, userEmail?: string) {
  const access = await checkWorkflowAccess(workflowId, userId, userEmail, db);
  if (!access.ok) return null;
  const { data, error } = await db.from("workflows").select("*").eq("id", workflowId).maybeSingle();
  if (error || !data || data.type !== "flow") return null;
  return { workflow: data as Record<string, unknown>, access };
}

export const canvasRouter = Router();

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    const parsed: unknown = JSON.parse(cleaned);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function preserveFlowMetadata(next: FlowConfig, previous: FlowConfig): FlowConfig {
  for (const key of ["docx_template_id", "html_template_document_id", "html_template_project_id", "html_template_zone_mapping"] as const) {
    if (previous[key] !== undefined) next[key] = previous[key] as never;
  }
  return next;
}

function replacePipeModels(method: string, changes: Array<{ pipe_id: string; model: string }>): string {
  let result = method;
  for (const change of changes) {
    const section = new RegExp(`(^\\[pipe\\.${change.pipe_id.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}\\][\\s\\S]*?)(?=^\\[pipe\\.|\\s*$)`, "m");
    result = result.replace(section, (block) => {
      if (/^model\s*=\s*"[^"]*"/m.test(block)) return block.replace(/^model\s*=\s*"[^"]*"/m, `model = "${change.model}"`);
      return block;
    });
  }
  return result;
}

function htmlWithZoneLabels(template: Awaited<ReturnType<typeof loadHtmlTemplateDocument>>): string {
  const css = `<style>[data-mike-zone-id]{outline:2px solid #00b98b!important;outline-offset:2px!important;position:relative!important}[data-mike-zone-id]::before{content:attr(data-mike-zone-id) " · " attr(data-mike-zone-kind);position:absolute;z-index:2147483647;top:0;left:0;background:#00b98b;color:#fff;font:700 12px/1.2 Arial,sans-serif;padding:4px 7px;border-radius:0 0 5px 0;pointer-events:none}</style>`;
  return template.html.replace(/<\/head\s*>/i, `${css}</head>`);
}

function responseText(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const root = payload as Record<string, unknown>;
  if (typeof root.output_text === "string") return root.output_text;
  const chunks: string[] = [];
  for (const item of Array.isArray(root.output) ? root.output : []) {
    if (!item || typeof item !== "object") continue;
    for (const part of Array.isArray((item as Record<string, unknown>).content) ? (item as Record<string, unknown>).content as unknown[] : []) {
      if (part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string") chunks.push((part as Record<string, unknown>).text as string);
    }
  }
  return chunks.join("\n").trim();
}

function validateMappedHtmlZones(method: string, template: Awaited<ReturnType<typeof loadHtmlTemplateDocument>>, mapping: FlowConfig["html_template_zone_mapping"]): string | null {
  if (!template.zones.length) return null;
  const match = method.match(/^\[pipe\.template_orchestrator\]([\s\S]*?)(?=^\[pipe\.|\s*$)/m);
  const prompt = match?.[1] ?? "";
  if (!prompt || !/zones/i.test(prompt)) return "The template orchestrator must return a zones object for the selected HTML template.";
  for (const zone of template.zones) {
    if (!prompt.includes(zone.id)) return `Template HTML: template_orchestrator is missing ${zone.id}.`;
    if (mapping?.[zone.id]?.disabled && !prompt.includes("__MIKE_ZONE_UNUSED__")) return `Template HTML: disabled zone ${zone.id} must return __MIKE_ZONE_UNUSED__.`;
  }
  return null;
}

canvasRouter.get("/workflows", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const db = createServerSupabase();
  const { data, error } = await db.rpc("get_workflows_overview", {
    p_user_id: userId,
    p_user_email: userEmail?.trim().toLowerCase() || null,
    p_type: "flow",
    p_scope: "all",
    p_limit: 1000,
    p_offset: 0,
    p_search_term: null,
    p_sort_key: "created",
    p_sort_direction: "desc",
    p_practice: null,
    p_language: null,
    p_jurisdiction: null,
  });
  if (error) return void res.status(500).json({ detail: "Failed to load Canvas workflows." });
  res.json((data ?? []).filter((row: Record<string, unknown>) => row.type === "flow").map((row: Record<string, unknown>) => ({
    ...row,
    flow_config: null,
    metadata: {
      title: typeof row.title === "string" ? row.title : "",
      type: "flow",
      description: null,
      contributors: [],
      language: typeof row.language === "string" ? row.language : "English",
      version: null,
      practice: typeof row.practice === "string" ? row.practice : null,
      jurisdictions: Array.isArray(row.jurisdictions) ? row.jurisdictions : [],
    },
    skill_md: null,
    is_system: false,
  })));
}));

canvasRouter.post("/workflows", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const flowConfig = parseFlowConfig(req.body?.flow_config);
  if (!title) return void res.status(400).json({ detail: "title is required" });
  if (!flowConfig) return void res.status(400).json({ detail: "A valid Canvas flow_config is required." });

  const db = createServerSupabase();
  let orgId: string | null = null;
  if (req.body?.org_id != null) {
    if (typeof req.body.org_id !== "string" || !req.body.org_id.trim())
      return void res.status(400).json({ detail: "org_id must be a non-empty string" });
    orgId = req.body.org_id.trim();
    const role = await getOrgRole(userId, orgId, db);
    if (!role || await isPersonalOrg(db, orgId))
      return void res.status(400).json({ detail: "You are not a member of that organization." });
  }
  const visibility = parseContentVisibility(req.body?.visibility, orgId);
  if (!visibility.ok) return void res.status(400).json({ detail: visibility.detail });
  const normalizedFlow = storeMethodWhenRunnable(flowConfig, title);
  const { data, error } = await db.from("workflows").insert({
    user_id: userId,
    org_id: orgId,
    visibility: visibility.visibility ?? "private",
    title,
    type: "flow",
    prompt_md: null,
    columns_config: null,
    flow_config: normalizedFlow,
    language: "French",
    practice: "General Transactions",
    jurisdictions: ["General"],
  }).select("*").single();
  if (error || !data) return void res.status(500).json({ detail: "Failed to create Canvas workflow." });
  res.status(201).json({ ...data, allow_edit: true, is_owner: true, access_role: "owner" });
}));

canvasRouter.get("/workflows/:workflowId", requireAuth, asyncRoute(async (req, res) => {
  const found = await getCanvasWorkflow(
    createServerSupabase(), req.params.workflowId,
    res.locals.userId as string, res.locals.userEmail as string | undefined,
  );
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  res.json({ ...found.workflow, allow_edit: can(found.access.projectRole, "content.edit"), is_owner: can(found.access.projectRole, "access.manage"), access_role: found.access.projectRole });
}));

canvasRouter.patch("/workflows/:workflowId", requireAuth, asyncRoute(async (req, res) => {
  const db = createServerSupabase();
  const found = await getCanvasWorkflow(db, req.params.workflowId, res.locals.userId as string, res.locals.userEmail as string | undefined);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  if (!can(found.access.projectRole, "content.edit")) return void res.status(403).json({ detail: "You do not have permission to edit this Canvas." });
  const updates: Record<string, unknown> = {};
  if (req.body?.title !== undefined) {
    if (typeof req.body.title !== "string" || !req.body.title.trim()) return void res.status(400).json({ detail: "title must be a non-empty string" });
    updates.title = req.body.title.trim();
  }
  if (req.body?.flow_config !== undefined) {
    const flowConfig = parseFlowConfig(req.body.flow_config);
    if (!flowConfig) return void res.status(400).json({ detail: "A valid Canvas flow_config is required." });
    updates.flow_config = storeMethodWhenRunnable(flowConfig, typeof updates.title === "string" ? updates.title : String(found.workflow.title ?? "Mike Canvas"));
  }
  if (!Object.keys(updates).length) return void res.status(400).json({ detail: "No Canvas changes provided." });
  const { data, error } = await db.from("workflows").update(updates).eq("id", req.params.workflowId).select("*").single();
  if (error || !data) return void res.status(500).json({ detail: "Failed to update Canvas workflow." });
  res.json({ ...data, allow_edit: true, is_owner: can(found.access.projectRole, "access.manage"), access_role: found.access.projectRole });
}));

canvasRouter.delete("/workflows/:workflowId", requireAuth, asyncRoute(async (req, res) => {
  const db = createServerSupabase();
  const found = await getCanvasWorkflow(db, req.params.workflowId, res.locals.userId as string, res.locals.userEmail as string | undefined);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  if (!can(found.access.projectRole, "container.delete")) return void res.status(403).json({ detail: "Only a Canvas owner can delete it." });
  const { error } = await db.from("workflows").delete().eq("id", req.params.workflowId);
  if (error) return void res.status(500).json({ detail: "Failed to delete Canvas workflow." });
  res.status(204).send();
}));

canvasRouter.post("/workflows/:workflowId/pipelex-map", requireAuth, asyncRoute(async (req, res) => {
  const found = await getCanvasWorkflow(createServerSupabase(), req.params.workflowId, res.locals.userId as string, res.locals.userEmail as string | undefined);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  const flow = parseFlowConfig(req.body?.flow_config ?? found.workflow.flow_config);
  if (!flow) return void res.status(400).json({ detail: "A valid Canvas flow_config is required." });
  try {
    res.json(await mapFlowWithPipelex({ flow: flow as unknown as PipelexFlow, title: typeof found.workflow.title === "string" ? found.workflow.title : "Canvas Pipelex Map" }));
  } catch (error) {
    res.status(500).json({ detail: error instanceof Error ? error.message : "Pipelex validation failed." });
  }
}));

canvasRouter.post("/workflows/:workflowId/pipelex-generate", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt) return void res.status(400).json({ detail: "prompt is required" });
  if (prompt.length > 30_000) return void res.status(413).json({ detail: "Canvas prompt is too long." });

  const db = createServerSupabase();
  const found = await getCanvasWorkflow(db, req.params.workflowId, userId, userEmail);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  if (!can(found.access.projectRole, "content.edit")) return void res.status(403).json({ detail: "You do not have permission to edit this Canvas." });

  const selectedModel = resolveModel(typeof req.body?.model === "string" ? req.body.model : null, "gpt-6.1-sol");
  const apiKeys = await getUserApiKeys(userId, db);
  if (!hasApiKeyForModel(selectedModel, apiKeys)) {
    return void res.status(400).json({ detail: `Configure a working API key for ${selectedModel} in Mike settings first.` });
  }

  const allowedToolIds = Array.isArray(req.body?.allowed_tools)
    ? req.body.allowed_tools.filter((tool: unknown): tool is string => typeof tool === "string" && ["documents", "docx", "render_html_template"].includes(tool))
    : ["documents", "docx"];
  const docxTemplateId = typeof req.body?.docx_template_id === "string" ? req.body.docx_template_id.trim() : "";
  const docxTemplate = docxTemplateId ? await loadDocxAnalysisTemplate(db, userId, docxTemplateId) : null;
  if (docxTemplateId && !docxTemplate) return void res.status(404).json({ detail: "Template DOCX introuvable." });
  const htmlDocumentId = typeof req.body?.html_template_document_id === "string" ? req.body.html_template_document_id.trim() : "";
  const htmlProjectId = typeof req.body?.html_template_project_id === "string" ? req.body.html_template_project_id.trim() : "";
  let templateContext = "";
  let htmlTemplate: Awaited<ReturnType<typeof loadHtmlTemplateDocument>> | null = null;
  let zoneMappingToStore: FlowConfig["html_template_zone_mapping"];
  if (allowedToolIds.includes("render_html_template") || htmlDocumentId || htmlProjectId) {
    if (!htmlDocumentId || !htmlProjectId) return void res.status(400).json({ detail: "Select both an HTML template and its project." });
    htmlTemplate = await loadHtmlTemplateDocument({ db, userId, userEmail, projectId: htmlProjectId, documentId: htmlDocumentId });
    if (!htmlTemplate.variables.escaped.length && !htmlTemplate.variables.raw.length && !htmlTemplate.zones.length) {
      return void res.status(400).json({ detail: "The selected HTML template has no Canvas variables or zones." });
    }
    const rawMapping = req.body?.html_template_zone_mapping;
    const mapping = rawMapping && typeof rawMapping === "object" && !Array.isArray(rawMapping)
      ? rawMapping as Record<string, unknown>
      : {};
    const normalizedMapping: NonNullable<FlowConfig["html_template_zone_mapping"]> = {};
    const zoneLines = htmlTemplate.zones.map((zone) => {
      const raw = mapping[zone.id];
      const item = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
      const disabled = item.disabled === true;
      const role = typeof item.role === "string" ? item.role.slice(0, 80) : "free";
      const format = typeof item.format === "string" ? item.format.slice(0, 40) : zone.kind;
      const instruction = typeof item.instruction === "string" ? item.instruction.trim().slice(0, 500) : "";
      normalizedMapping[zone.id] = { role, format, ...(instruction ? { instruction } : {}), disabled };
      return `- ${zone.id} (${zone.kind}; ${zone.label}; ${zone.required ? "required" : "optional"}) => role=${role}; format=${format}; ${disabled ? "DISABLED: return exactly __MIKE_ZONE_UNUSED__" : `instruction=${instruction || "use the relevant content"}`}`;
    });
    zoneMappingToStore = normalizedMapping;
    const legacyVars = [...htmlTemplate.variables.escaped, ...htmlTemplate.variables.raw];
    const outputShape = htmlTemplate.zones.length
      ? `Output exactly {"zones": { ${htmlTemplate.zones.map((zone) => `"${zone.id}": "..."`).join(", ")} }}. Include every zone id. Disabled zones must contain exactly __MIKE_ZONE_UNUSED__.`
      : `This is a legacy-variable template, not a zones template. The final JSON must contain exactly these direct keys: ${legacyVars.join(", ")}. Use plain text for escaped variables and HTML strings only for raw variables: ${htmlTemplate.variables.raw.join(", ") || "none"}.`;
    templateContext = `\n\nHTML TEMPLATE CONTEXT (selected by the user):\nFilename: ${htmlTemplate.filename}\nZones:\n${zoneLines.join("\n") || "No neutral zones."}\nLegacy variables: escaped=${htmlTemplate.variables.escaped.join(", ") || "none"}; raw=${htmlTemplate.variables.raw.join(", ") || "none"}\n${outputShape}\nPreserve the Canvas request's substantive intent in every section.`;
  }

  const docxContext = docxTemplate ? `\n\nDOCX OUTPUT TEMPLATE CONTEXT:\n${templateInstructionForPipelex(docxTemplate)}\nThe final pipeline output must follow this JSON structure so the selected DOCX template can render it.` : "";
  const toolsContext = `Allowed Mike tools: ${allowedToolIds.join(", ") || "none"}. Do not invent unavailable tools. If HTML template is selected, use the supplied template context and include both a content_orchestrator and then a template_orchestrator. If selected, retain the selected HTML template and zone mapping in the generated flow config.${docxContext}`;
  const systemPrompt = `You generate valid Pipelex MTHDS bundles for the Mike Canvas workflow editor. Return only raw TOML, without markdown.\n\nRequirements:\n- domain = "mike_canvas"; define DocumentText, UserSelection, CanvasResult concepts.\n- Use PipeLLM for model work, PipeSequence for sequential work, PipeParallel for independent branches followed by synthesis.\n- Use model = "gpt-6.1-sol" by default for generated PipeLLM blocks unless the user explicitly asks otherwise. Use current supported Mike model IDs only.\n- For document analysis, extract compact facts and short citations before later analysis; avoid passing the full document repeatedly.\n- In prompts, each @variable must be alone on its own line.\n- Use stable ASCII pipe ids and French prompts for a French request.\n- Do not invent tools or unsupported Pipelex pipe types.\n${toolsContext}${templateContext}`;
  const raw = await completeText({
    model: selectedModel,
    systemPrompt,
    user: `Canvas workflow request:\n${prompt}${templateContext}`,
    maxTokens: 9_000,
    apiKeys,
  });
  const method = raw.trim().replace(/^```(?:toml|mthds)?\s*/i, "").replace(/```\s*$/, "").trim();
  let parsedFlow: FlowConfig;
  try {
    const parsed = parseMthdsToFlowConfig(method);
    const validated = parseFlowConfig(parsed);
    if (!validated) throw new Error("The generated workflow contains unsupported Canvas steps.");
    parsedFlow = validated;
  } catch (error) {
    return void res.status(422).json({ detail: error instanceof Error ? error.message : "The generated MTHDS bundle could not be parsed." });
  }
  if (htmlTemplate) {
    parsedFlow.html_template_document_id = htmlTemplate.id;
    parsedFlow.html_template_project_id = htmlProjectId;
    if (zoneMappingToStore) parsedFlow.html_template_zone_mapping = zoneMappingToStore;
  }
  if (docxTemplate) parsedFlow.docx_template_id = docxTemplate.id;
  parsedFlow.pipelex_mthds = method;
  const validation = await mapFlowWithPipelex({ flow: parsedFlow as unknown as PipelexFlow, title: String(found.workflow.title ?? "Mike Canvas") });
  if (!validation.ok) {
    return void res.status(422).json({ detail: validation.error ?? "Pipelex validation failed.", pipelex: validation });
  }
  const { data, error } = await db.from("workflows").update({ flow_config: parsedFlow }).eq("id", req.params.workflowId).select("id").single();
  if (error || !data) return void res.status(500).json({ detail: "The generated Canvas could not be saved." });
  res.json({ flow_config: parsedFlow, pipelex: validation });
}));

canvasRouter.post("/workflows/:workflowId/pipelex-edit", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const db = createServerSupabase();
  const found = await getCanvasWorkflow(db, req.params.workflowId, userId, userEmail);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  if (!can(found.access.projectRole, "content.edit")) return void res.status(403).json({ detail: "You do not have permission to edit this Canvas." });
  const flow = parseFlowConfig(req.body?.flow_config ?? found.workflow.flow_config);
  if (!flow) return void res.status(400).json({ detail: "A valid Canvas flow_config is required." });
  const instruction = typeof req.body?.instruction === "string" ? req.body.instruction.trim() : "";
  const providedMethod = typeof req.body?.method === "string" ? req.body.method.trim() : "";
  if ((!instruction && !providedMethod) || instruction.length > 12_000 || providedMethod.length > 300_000) return void res.status(400).json({ detail: "Provide a concise instruction or a valid MTHDS bundle." });
  const currentMethod = flow.pipelex_mthds?.trim() || flowConfigWithStoredMthds(flow as unknown as PipelexFlow, String(found.workflow.title ?? "Mike Canvas")).pipelex_mthds;
  if (!currentMethod?.trim()) return void res.status(409).json({ detail: "Generate a Pipelex workflow before editing it." });
  let method = providedMethod;
  if (!method) {
    const model = resolveModel(typeof req.body?.model === "string" ? req.body.model : null, "gpt-6.1-sol");
    const apiKeys = await getUserApiKeys(userId, db);
    if (!hasApiKeyForModel(model, apiKeys)) return void res.status(400).json({ detail: `Configure a working API key for ${model} in Mike settings first.` });
    const tools = Array.isArray(req.body?.allowed_tools) ? req.body.allowed_tools.filter((tool: unknown): tool is string => typeof tool === "string").join(", ") : "existing workflow tools";
    const raw = await completeText({
      model, apiKeys, maxTokens: 9_000,
      systemPrompt: `Edit the supplied Pipelex MTHDS bundle according to the user's instruction. Return only valid raw TOML. Keep the same Mike Canvas domain and supported pipe types. Preserve useful existing reasoning, branching, tool configuration, selected template IDs and zone mapping. Do not add old or unsupported model IDs. Allowed tools: ${tools}. If this Canvas uses an HTML template, preserve content_orchestrator followed by template_orchestrator and preserve its zones/mapping.`,
      user: `Canvas title: ${String(found.workflow.title ?? "Mike Canvas")}\n\nExisting MTHDS:\n${currentMethod}\n\nRequested change:\n${instruction}`,
    });
    method = raw.trim().replace(/^```(?:toml|mthds)?\s*/i, "").replace(/```\s*$/, "").trim();
  }
  const validation = await validateMthdsBundle({ method });
  if (!validation.ok) return void res.status(422).json({ detail: validation.error ?? "Edited MTHDS bundle failed validation.", pipelex: validation });
  let next: FlowConfig;
  try { next = preserveFlowMetadata(parseMthdsToFlowConfig(method), flow); }
  catch (cause) { return void res.status(422).json({ detail: cause instanceof Error ? cause.message : "Edited MTHDS bundle could not be parsed." }); }
  const htmlDocumentId = typeof req.body?.html_template_document_id === "string" ? req.body.html_template_document_id.trim() : flow.html_template_document_id;
  const htmlProjectId = typeof req.body?.html_template_project_id === "string" ? req.body.html_template_project_id.trim() : flow.html_template_project_id;
  const nextMapping = req.body?.html_template_zone_mapping && typeof req.body.html_template_zone_mapping === "object"
    ? req.body.html_template_zone_mapping as FlowConfig["html_template_zone_mapping"]
    : flow.html_template_zone_mapping;
  if (htmlDocumentId && htmlProjectId) {
    const template = await loadHtmlTemplateDocument({ db, userId, userEmail, projectId: htmlProjectId, documentId: htmlDocumentId });
    const mappingError = validateMappedHtmlZones(method, template, nextMapping);
    if (mappingError) return void res.status(422).json({ detail: mappingError });
    next.html_template_document_id = htmlDocumentId;
    next.html_template_project_id = htmlProjectId;
    if (nextMapping) next.html_template_zone_mapping = nextMapping;
  }
  next.pipelex_mthds = method;
  if (req.body?.preview_only !== true) {
    const { error } = await db.from("workflows").update({ flow_config: next }).eq("id", req.params.workflowId);
    if (error) return void res.status(500).json({ detail: "Could not save the edited Canvas." });
  }
  res.json({ flow_config: next, current_method: currentMethod, pipelex: validation });
}));

canvasRouter.post("/workflows/:workflowId/pipelex-model-audit", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const db = createServerSupabase();
  const found = await getCanvasWorkflow(db, req.params.workflowId, userId, res.locals.userEmail as string | undefined);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  const flow = parseFlowConfig(req.body?.flow_config ?? found.workflow.flow_config);
  if (!flow) return void res.status(400).json({ detail: "A valid Canvas flow_config is required." });
  const method = flow.pipelex_mthds?.trim();
  if (!method) return void res.status(409).json({ detail: "Generate or map the Pipelex workflow first." });
  const modelPattern = /^\[pipe\.([A-Za-z0-9_-]+)\][^\[]*?^model\s*=\s*["']([^"']+)["']/gms;
  const blocks: Array<{ pipe_id: string; current_model: string; description: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = modelPattern.exec(method))) blocks.push({ pipe_id: match[1], current_model: match[2], description: method.slice(match.index, modelPattern.lastIndex).match(/^description\s*=\s*["']([^"']*)/m)?.[1] ?? match[1] });
  if (!blocks.length) return void res.status(400).json({ detail: "No PipeLLM model block found." });
  const catalog = builtInModelIds();
  const heuristic: Array<typeof blocks[number] & { suggested_model: string; risk_level: "low" | "medium" | "high"; reason: string; apply: boolean }> = blocks.map((block) => {
    const lightTask = /extract|format|template|orchestrat|metadata|classification|map|normaliz/i.test(`${block.description} ${block.pipe_id}`);
    const suggested = lightTask ? "gpt-6-luna" : block.current_model;
    return { ...block, suggested_model: catalog.includes(suggested) ? suggested : block.current_model, risk_level: lightTask ? "low" as const : "medium" as const, reason: lightTask ? "Étape de structuration légère : le modèle économique paraît suffisant." : "Étape de raisonnement substantiel : conserver le modèle actuel.", apply: lightTask && block.current_model !== suggested };
  });
  const requestedModel = resolveModel(typeof req.body?.model === "string" ? req.body.model : null, "gpt-6-luna");
  const apiKeys = await getUserApiKeys(userId, db);
  let items = heuristic;
  let source: "api" | "heuristic" = "heuristic";
  let auditModel = "";
  if (hasApiKeyForModel(requestedModel, apiKeys)) {
    auditModel = requestedModel;
    try {
      const raw = await completeText({ model: requestedModel, apiKeys, maxTokens: 3000,
        systemPrompt: `Audit model cost versus quality for these MTHDS PipeLLM blocks. Return only JSON {"items":[{"pipe_id":"...","suggested_model":"...","risk_level":"low|medium|high","reason":"...","apply":true}]}. Only use model ids from this allowlist: ${catalog.join(", ")}. Preserve the current model for high-stakes substantive legal reasoning; downgrade extraction, short synthesis and formatting only when low risk.`,
        user: JSON.stringify({ pipes: blocks, heuristic }) });
      const parsed = extractJsonObject(raw);
      if (Array.isArray(parsed?.items)) {
        const byId = new Map((parsed.items as unknown[]).filter((item): item is Record<string, unknown> => !!item && typeof item === "object").map((item) => [String(item.pipe_id ?? ""), item]));
        items = heuristic.map((fallback) => {
          const item = byId.get(fallback.pipe_id);
          const model = typeof item?.suggested_model === "string" && catalog.includes(item.suggested_model) ? item.suggested_model : fallback.suggested_model;
          const risk = ["low", "medium", "high"].includes(String(item?.risk_level)) ? item?.risk_level as "low" | "medium" | "high" : fallback.risk_level;
          return { ...fallback, suggested_model: model, risk_level: risk, reason: typeof item?.reason === "string" ? item.reason.slice(0, 500) : fallback.reason, apply: item?.apply === true && model !== fallback.current_model };
        });
        source = "api";
      }
    } catch { /* Keep the deterministic audit if the optional model audit fails. */ }
  }
  const changed = items.filter((item) => item.suggested_model !== item.current_model);
  res.json({ source, audit_model: auditModel, method, items, summary: { total_pipes: items.length, proposed_changes: changed.length, auto_apply_changes: items.filter((item) => item.apply).length, current_models: [...new Set(items.map((item) => item.current_model))], suggested_models: [...new Set(items.map((item) => item.suggested_model))] } });
}));

canvasRouter.post("/workflows/:workflowId/pipelex-model-apply", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const db = createServerSupabase();
  const found = await getCanvasWorkflow(db, req.params.workflowId, userId, userEmail);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  if (!can(found.access.projectRole, "content.edit")) return void res.status(403).json({ detail: "You do not have permission to edit this Canvas." });
  const flow = parseFlowConfig(req.body?.flow_config ?? found.workflow.flow_config);
  const changes = Array.isArray(req.body?.changes) ? req.body.changes as Array<{ pipe_id?: unknown; model?: unknown }> : [];
  if (!flow || !flow.pipelex_mthds || !changes.length) return void res.status(400).json({ detail: "A valid Canvas and at least one model change are required." });
  const catalog = new Set(builtInModelIds());
  const validChanges = changes.filter((change): change is { pipe_id: string; model: string } => typeof change.pipe_id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(change.pipe_id) && typeof change.model === "string" && catalog.has(change.model));
  if (!validChanges.length) return void res.status(400).json({ detail: "No supported model changes were provided." });
  const method = replacePipeModels(flow.pipelex_mthds, validChanges);
  if (typeof flow.html_template_document_id === "string" && flow.html_template_document_id && typeof flow.html_template_project_id === "string" && flow.html_template_project_id) {
    const template = await loadHtmlTemplateDocument({ db, userId, userEmail, projectId: flow.html_template_project_id, documentId: flow.html_template_document_id });
    const mappingError = validateMappedHtmlZones(method, template, flow.html_template_zone_mapping);
    if (mappingError) return void res.status(422).json({ detail: mappingError });
  }
  const validation = await validateMthdsBundle({ method });
  if (!validation.ok) return void res.status(422).json({ detail: validation.error ?? "Updated MTHDS bundle failed validation.", pipelex: validation });
  const next = preserveFlowMetadata(parseMthdsToFlowConfig(method), flow);
  next.pipelex_mthds = method;
  const { error } = await db.from("workflows").update({ flow_config: next }).eq("id", req.params.workflowId);
  if (error) return void res.status(500).json({ detail: "Could not save model changes." });
  res.json({ flow_config: next, pipelex: validation });
}));

canvasRouter.post("/workflows/:workflowId/html-zone-mapping-auto", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const db = createServerSupabase();
  const found = await getCanvasWorkflow(db, req.params.workflowId, userId, userEmail);
  if (!found) return void res.status(404).json({ detail: "Canvas not found." });
  const flow = parseFlowConfig(req.body?.flow_config ?? found.workflow.flow_config);
  if (!flow) return void res.status(400).json({ detail: "A valid Canvas flow_config is required." });
  const projectId = typeof req.body?.html_template_project_id === "string" ? req.body.html_template_project_id : flow.html_template_project_id;
  const documentId = typeof req.body?.html_template_document_id === "string" ? req.body.html_template_document_id : flow.html_template_document_id;
  if (!projectId || !documentId) return void res.status(400).json({ detail: "Select an HTML template first." });
  const template = await loadHtmlTemplateDocument({ db, userId, userEmail, projectId, documentId });
  if (!template.zones.length) return void res.status(400).json({ detail: "This template has no neutral Canvas zones." });
  const apiKeys = await getUserApiKeys(userId, db);
  const model = "gpt-6-luna";
  if (!apiKeys.openai?.trim()) return void res.status(400).json({ detail: "Configure an OpenAI API key to use visual zone mapping." });
  const screenshot = await htmlToPngBuffer(htmlWithZoneLabels(template), { width: 1200, height: 1600 });
  const context = [String(req.body?.canvas_prompt ?? "").trim(), flow.pipelex_mthds ?? "", JSON.stringify(flow.steps.map((step) => {
    const config = (step as unknown as Record<string, unknown>).config;
    return { type: step.type, title: step.title, prompt: step.type === "prompt" && config && typeof config === "object" ? (config as Record<string, unknown>).prompt_md : undefined };
  }))].filter(Boolean).join("\n\n").slice(0, 40_000);
  const response = await fetch("https://api.openai.com/v1/responses", { method: "POST", headers: { Authorization: `Bearer ${apiKeys.openai}`, "Content-Type": "application/json" }, body: JSON.stringify({
    model,
    instructions: `Tu assignes les zones visuelles d'un template HTML aux contenus d'un workflow Canvas. La capture contient les identifiants de zone en vert. Le texte dans le template peut être du lorem/placeholder: ne le prends pas pour la demande métier. Utilise d'abord le contexte MTHDS et l'intention utilisateur. Distingue les sections métier (exemple avocat vs profil prudent) si le workflow les prévoit. Renvoie uniquement du JSON strict {"mapping":{"zone_1":{"role":"analysis","format":"html","instruction":"...","disabled":false}},"notes":"..."}. Rôles autorisés: title, subtitle, executive_summary, facts, analysis, risks, clauses, questions, recommendations, conclusion, free. Formats: text, html, table, list, title, aside, footer. Ne crée pas d'identifiant.`,
    input: [{ role: "user", content: [{ type: "input_text", text: JSON.stringify({ filename: template.filename, zones: template.zones, current_mapping: req.body?.current_mapping ?? flow.html_template_zone_mapping ?? {}, workflow_context: context }) }, { type: "input_image", image_url: `data:image/png;base64,${screenshot.toString("base64")}` }] }], max_output_tokens: 2500,
  }) });
  if (!response.ok) return void res.status(502).json({ detail: `Visual mapping request failed (${response.status}).` });
  const raw = responseText(await response.json());
  const parsed = extractJsonObject(raw);
  const rawMapping = parsed?.mapping && typeof parsed.mapping === "object" ? parsed.mapping as Record<string, unknown> : {};
  const mapping: NonNullable<FlowConfig["html_template_zone_mapping"]> = {};
  for (const zone of template.zones) {
    const candidate = rawMapping[zone.id];
    const item = candidate && typeof candidate === "object" ? candidate as Record<string, unknown> : {};
    const prior = flow.html_template_zone_mapping?.[zone.id];
    mapping[zone.id] = {
      role: typeof item.role === "string" ? item.role : prior?.role ?? "free",
      format: typeof item.format === "string" ? item.format : prior?.format ?? zone.kind,
      instruction: typeof item.instruction === "string" ? item.instruction.slice(0, 500) : prior?.instruction ?? "",
      disabled: typeof item.disabled === "boolean" ? item.disabled : prior?.disabled ?? false,
    };
  }
  res.json({ model, mapping, notes: typeof parsed?.notes === "string" ? parsed.notes : "", zones: template.zones, screenshot_data_url: `data:image/png;base64,${screenshot.toString("base64")}` });
}));

canvasRouter.use(routerErrorHandler("[canvas]"));
