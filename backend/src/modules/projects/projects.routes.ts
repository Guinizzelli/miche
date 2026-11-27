// HTTP layer for the projects module. Handlers parse params/query/body, call
// the service functions in projects.service.ts, and map their typed results
// onto status codes and JSON bodies. Endpoint registration order is
// deliberate — routes shadow each other, so keep new routes below the
// specific paths they must not capture.

import { Router, type Response } from "express";
import { requireAuth, requireMfaIfEnrolled } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { createServerSupabase } from "../../lib/supabase";
import { checkProjectAccess } from "../../lib/access";
import { sendInternalError } from "../../lib/httpError";
import {
  DOCUMENT_WORKSPACE_MISMATCH_CODE,
  DOCUMENT_WORKSPACE_MISMATCH_DETAIL,
} from "../../lib/documentWorkspace";
import { parsePaginationQuery } from "../../lib/pagination";
import { normalizeSearchTerm } from "../../lib/search";
import {
  resolveWorkspaceFilter,
  sendWorkspaceFailure,
} from "../../lib/workspace";
import { parseProjectSort } from "../../lib/sort";
import { parseProjectScope } from "./projects.overview";
import { can } from "../../lib/permissions";
import {
  ensureHtmlCanvasTemplate,
  extractTemplateVariables,
  extractTemplateZones,
  loadHtmlTemplateDocument,
  type HtmlTemplateZone,
} from "../../lib/htmlTemplates";
import { createGeneratedDocument } from "../documents/documents.service";
import {
  getProjectsOverview,
  getProjectSummaries,
  searchProjectDirectory,
  getProjectFilterOptions,
  listProjectIds,
  createProject,
  getProjectDetail,
  getProjectPeople,
  listProjectAccess,
  grantProjectAccess,
  revokeProjectAccess,
  updateProject,
  deleteProject,
  exportProjectManifest,
  listProjectDocuments,
  getProjectDirectoryLevel,
  assignOrCopyDocument,
  renameProjectDocument,
  listProjectChats,
  createProjectStyleExtractionRun,
  listProjectStyleExtractionRuns,
  getProjectStyleExtractionRun,
  retryFailedProjectStyleExtractionResults,
  createProjectStyleProfiles,
  createProjectStyleDraftV0,
  getProjectStyleDraftV0,
  listProjectStyleDraftV0,
  createProjectStyleDraftV1,
  getProjectStyleDraftV1,
  listProjectStyleDraftProfileSets,
  listProjectStyleDraftV1Runs,
  retryProjectStyleDraftV1,
  selectProjectStyleDraftV1Variant,
  createProjectFolder,
  updateProjectFolder,
  deleteProjectFolder,
  moveProjectDocument,
  resolveProjectFolderPath,
  normalizeOptionalString,
  type ProjectAccessFailure,
} from "./projects.service";

export const projectsRouter = Router();

projectsRouter.post("/:projectId/style-drafts", requireAuth, asyncRoute(async (req, res) => {
  const result = await createProjectStyleDraftV0(createServerSupabase(), {
    projectId: req.params.projectId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
    mode: req.body?.mode,
    input: req.body?.input,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "forbidden") return void res.status(403).json({ detail: result.detail });
    if (result.kind === "validation") return void res.status(400).json({ detail: result.detail });
    if (result.kind === "model") return void res.status(result.status).json({ code: result.code, detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.status(201).json(result.data);
}));

projectsRouter.get("/:projectId/style-drafts", requireAuth, asyncRoute(async (req, res) => {
  const result = await listProjectStyleDraftV0(createServerSupabase(), {
    projectId: req.params.projectId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.get("/:projectId/style-drafts/:draftId", requireAuth, asyncRoute(async (req, res) => {
  const result = await getProjectStyleDraftV0(createServerSupabase(), {
    projectId: req.params.projectId,
    draftId: req.params.draftId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.get("/:projectId/style-draft-profiles", requireAuth, asyncRoute(async (req, res) => {
  const result = await listProjectStyleDraftProfileSets(createServerSupabase(), {
    projectId: req.params.projectId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.post("/:projectId/style-drafts/:draftId/v1", requireAuth, asyncRoute(async (req, res) => {
  const result = await createProjectStyleDraftV1(createServerSupabase(), {
    projectId: req.params.projectId,
    draftId: req.params.draftId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
    profileCorpusHash: req.body?.profile_corpus_hash,
    profileModelId: req.body?.profile_model_id,
    profilePromptVersion: req.body?.profile_prompt_version,
    profileExtractionRunId: req.body?.profile_extraction_run_id,
    axes: req.body?.axes,
    emphasizeMusicality: req.body?.emphasize_musicality,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "forbidden") return void res.status(403).json({ detail: result.detail });
    if (result.kind === "validation") return void res.status(400).json({ detail: result.detail });
    if (result.kind === "conflict") return void res.status(409).json({ detail: result.detail });
    if (result.kind === "unavailable") return void res.status(503).json({ detail: result.detail });
    if (result.kind === "model") return void res.status(result.status).json({ code: result.code, detail: result.detail });
    if (result.kind === "error") return void sendInternalError(res, result.error);
    return void sendInternalError(res, new Error(result.kind));
  }
  res.status(202).json(result.data);
}));

projectsRouter.get("/:projectId/style-drafts/:draftId/v1", requireAuth, asyncRoute(async (req, res) => {
  const result = await listProjectStyleDraftV1Runs(createServerSupabase(), {
    projectId: req.params.projectId,
    draftId: req.params.draftId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "error") return void sendInternalError(res, result.error);
    return void sendInternalError(res, new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.get("/:projectId/style-draft-v1/:runId", requireAuth, asyncRoute(async (req, res) => {
  const result = await getProjectStyleDraftV1(createServerSupabase(), {
    projectId: req.params.projectId,
    runId: req.params.runId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "error") return void sendInternalError(res, result.error);
    return void sendInternalError(res, new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.post("/:projectId/style-draft-v1/:runId/select", requireAuth, asyncRoute(async (req, res) => {
  const result = await selectProjectStyleDraftV1Variant(createServerSupabase(), {
    projectId: req.params.projectId,
    runId: req.params.runId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
    passId: req.body?.pass_id,
    variantId: req.body?.variant_id,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "forbidden") return void res.status(403).json({ detail: result.detail });
    if (result.kind === "validation") return void res.status(400).json({ detail: result.detail });
    if (result.kind === "conflict") return void res.status(409).json({ detail: result.detail });
    if (result.kind === "error") return void sendInternalError(res, result.error);
    return void sendInternalError(res, new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.post("/:projectId/style-draft-v1/:runId/retry", requireAuth, asyncRoute(async (req, res) => {
  const result = await retryProjectStyleDraftV1(createServerSupabase(), {
    projectId: req.params.projectId,
    runId: req.params.runId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "forbidden") return void res.status(403).json({ detail: result.detail });
    if (result.kind === "conflict") return void res.status(409).json({ detail: result.detail });
    if (result.kind === "error") return void sendInternalError(res, result.error);
    return void sendInternalError(res, new Error(result.kind));
  }
  res.status(202).json(result.data);
}));

projectsRouter.post("/:projectId/style-extractions", requireAuth, asyncRoute(async (req, res) => {
  const result = await createProjectStyleExtractionRun(createServerSupabase(), {
    projectId: req.params.projectId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
    documentIds: req.body?.document_ids,
    axes: req.body?.axes,
    model: req.body?.model,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: "Project or document not found." });
    if (result.kind === "forbidden") return void res.status(403).json({ detail: result.detail });
    if (result.kind === "validation") return void res.status(400).json({ detail: result.detail });
    if (result.kind === "conflict") return void res.status(409).json({ detail: result.detail });
    if (result.kind === "model") return void res.status(result.status).json({ code: result.code, detail: result.detail });
    return void sendInternalError(res, result.error);
  }
  res.status(202).json(result.data);
}));

projectsRouter.get("/:projectId/style-extractions", requireAuth, asyncRoute(async (req, res) => {
  const result = await listProjectStyleExtractionRuns(createServerSupabase(), {
    projectId: req.params.projectId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.get("/:projectId/style-extractions/:runId", requireAuth, asyncRoute(async (req, res) => {
  const result = await getProjectStyleExtractionRun(createServerSupabase(), {
    projectId: req.params.projectId,
    runId: req.params.runId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.post("/:projectId/style-extractions/:runId/retry", requireAuth, asyncRoute(async (req, res) => {
  const result = await retryFailedProjectStyleExtractionResults(createServerSupabase(), {
    projectId: req.params.projectId,
    runId: req.params.runId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "forbidden") return void res.status(403).json({ detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.json(result.data);
}));

projectsRouter.post("/:projectId/style-extractions/:runId/profiles", requireAuth, asyncRoute(async (req, res) => {
  const result = await createProjectStyleProfiles(createServerSupabase(), {
    projectId: req.params.projectId,
    runId: req.params.runId,
    userId: res.locals.userId as string,
    userEmail: res.locals.userEmail as string | undefined,
  });
  if (!result.ok) {
    if (result.kind === "not_found") return void res.status(404).json({ detail: result.detail });
    if (result.kind === "forbidden") return void res.status(403).json({ detail: result.detail });
    if (result.kind === "conflict") return void res.status(409).json({ detail: result.detail });
    return void sendInternalError(res, result.kind === "error" ? result.error : new Error(result.kind));
  }
  res.status(202).json(result.data);
}));

// Atelier HTML templates are project assets, not source documents. Keep them
// outside the normal document upload pipeline so arbitrary HTML is never sent
// through document extraction or conversion.
projectsRouter.get("/:projectId/html-templates", requireAuth, asyncRoute(async (req, res) => {
  const { projectId } = req.params;
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found." });
  const { data: rows, error } = await db
    .from("documents")
    .select("id, filename, updated_at")
    .eq("project_id", projectId)
    .eq("file_type", "html")
    .eq("status", "ready")
    .order("updated_at", { ascending: false });
  if (error) return void sendInternalError(res, error);

  const templates = await Promise.all((rows ?? []).map(async (row) => {
    try {
      const template = await loadHtmlTemplateDocument({
        db,
        userId,
        userEmail,
        projectId,
        documentId: row.id as string,
      });
      const html = ensureHtmlCanvasTemplate(template.html);
      return {
        ...template,
        html,
        html_preview: html,
        variables: extractTemplateVariables(html),
        zones: extractTemplateZones(html) as HtmlTemplateZone[],
      };
    } catch {
      return null;
    }
  }));
  res.json(templates.filter((template) => template !== null));
}));

projectsRouter.post("/:projectId/html-templates", requireAuth, asyncRoute(async (req, res) => {
  const { projectId } = req.params;
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const html = typeof req.body?.html === "string" ? req.body.html : "";
  const filename = typeof req.body?.filename === "string" ? req.body.filename : "template-html";
  if (!html.trim()) return void res.status(400).json({ detail: "HTML template is required." });
  if (Buffer.byteLength(html, "utf8") > 1_500_000)
    return void res.status(413).json({ detail: "HTML template exceeds the 1.5 MB limit." });

  const db = createServerSupabase();
  const access = await checkProjectAccess(projectId, userId, userEmail, db);
  if (!access.ok) return void res.status(404).json({ detail: "Project not found." });
  if (!can(access.projectRole, "content.edit"))
    return void res.status(403).json({ detail: "You cannot add templates to this project." });

  const saved = await createGeneratedDocument({
    db,
    userId,
    projectId,
    title: filename.replace(/\.html$/i, ""),
    extension: "html",
    contentType: "text/html; charset=utf-8",
    content: Buffer.from(html, "utf8"),
  });
  res.status(201).json({ ...saved, html });
}));

// GET /projects
// Pass ?include=documents to also receive each project's documents in the
// same response. The directory pickers (useDirectoryData) previously fanned
// out one GET /projects/:id per project to obtain those documents; with N
// projects that burst — auth check plus several DB queries per request —
// could overwhelm the Supabase gateway. Child and metadata queries remain
// bounded internally, including for legacy callers requesting the full list.
//
// Pagination is opt-in via query params (limit/offset/search/sort_key or
// key/scope). ProjectsOverview.tsx sends them. Legacy tabular-review project
// pickers call this with no query params and must keep getting the full,
// unpaginated list, so the branch below must never default
// to paginating a request that didn't ask for it. `include=documents` selects
// response fields, not pagination; older clients do not fetch another page.
const PROJECT_PAGINATION_QUERY_KEYS = [
  "limit",
  "offset",
  "search",
  "sort_key",
  "key",
  "sort_direction",
  "direction",
  "scope",
  "practice",
  "owner_user_id",
  "workspace",
];

projectsRouter.get("/", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const includeDocuments = req.query.include === "documents";
  const db = createServerSupabase();

  // GET /projects?view=directory-search — flat filename/project matches for
  // the document picker. Search results do not pretend that a partially
  // loaded project tree is a complete result set.
  if (req.query.view === "directory-search") {
    const searchTerm = normalizeSearchTerm(req.query.search);
    if (!searchTerm) return void res.json([]);
    const workspace = await resolveWorkspaceFilter(
      db,
      userId,
      req.query.workspace,
    );
    if (!workspace.ok) return void sendWorkspaceFailure(res, workspace);
    const result = await searchProjectDirectory(db, {
      userId,
      userEmail,
      searchTerm,
      pagination: parsePaginationQuery(req.query as Record<string, unknown>),
      workspace: workspace.workspace,
    });
    if (!result.ok) return void sendInternalError(res, result.error);
    return void res.json(result.data);
  }

  if (req.query.view === "summary") {
    const workspace = await resolveWorkspaceFilter(
      db,
      userId,
      req.query.workspace,
    );
    if (!workspace.ok) return void sendWorkspaceFailure(res, workspace);
    const result = await getProjectSummaries(db, {
      userId,
      userEmail,
      pagination: parsePaginationQuery(req.query as Record<string, unknown>),
      workspace: workspace.workspace,
    });
    if (!result.ok) return void sendInternalError(res, result.error);
    return void res.json(result.data);
  }

  const participatingOnly = req.query.participating === "true";
  // The IDE picker has no pagination UI. Workspace alone must not truncate
  // its list before the participation filter is applied.
  const hasPaginationParams = PROJECT_PAGINATION_QUERY_KEYS.some(
    (key) => req.query[key] !== undefined && !(participatingOnly && key === "workspace"),
  );
  const workspace = await resolveWorkspaceFilter(
    db,
    userId,
    req.query.workspace,
  );
  if (!workspace.ok) return void sendWorkspaceFailure(res, workspace);

  const result = await getProjectsOverview(db, {
    userId,
    userEmail,
    includeDocuments,
    // The IDE picker lists participation; organization administration and
    // audited private access do not make someone a project participant.
    participatingOnly,
    workspace: workspace.workspace,
    filters: hasPaginationParams
      ? {
          scope: parseProjectScope(req.query.scope),
          pagination: parsePaginationQuery(
            req.query as Record<string, unknown>,
          ),
          searchTerm: normalizeSearchTerm(req.query.search),
          sort: parseProjectSort(req.query as Record<string, unknown>),
          practice: normalizeSearchTerm(req.query.practice),
          ownerUserId: normalizeSearchTerm(req.query.owner_user_id),
          workspace: workspace.workspace,
        }
      : undefined,
  });
  if (!result.ok) return void sendInternalError(res, result.error);
  res.json(result.data);
}));

// POST /projects
projectsRouter.post("/", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  if (
    req.body &&
    typeof req.body === "object" &&
    "shared_with" in req.body
  )
    return void res.status(400).json({
      detail:
        "shared_with is no longer supported; use the project access endpoints.",
    });
  const { name, cm_number, practice, org_id, visibility, memory_enabled } =
    req.body as {
      name: string;
      cm_number?: string;
      practice?: string;
      org_id?: string | null;
      visibility?: unknown;
      memory_enabled?: boolean;
    };
  const db = createServerSupabase();

  const result = await createProject(db, {
    userId,
    name,
    cm_number,
    practice,
    org_id,
    visibility,
    memory_enabled,
  });
  if (!result.ok) {
    if (result.kind === "db_error")
      return void sendInternalError(res, result.error);
    return void res.status(400).json({ detail: result.detail });
  }
  res.status(201).json(result.project);
}));

// GET /projects/:projectId/directory
// Returns one folder level so file pickers can expand projects without
// downloading every document and subfolder for every project up front.
projectsRouter.get("/:projectId/directory", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await getProjectDirectoryLevel(db, {
    projectId,
    userId,
    userEmail,
    parentFolderId: normalizeOptionalString(req.query.parent_folder_id),
    pagination: parsePaginationQuery(req.query as Record<string, unknown>),
  });
  if (!result.ok) {
    if (result.kind === "forbidden")
      return void res.status(404).json({ detail: "Project not found" });
    return void sendInternalError(res, result.error);
  }
  res.json(result.body);
}));

// GET /projects/filter-options (must come before /:projectId routes)
projectsRouter.get("/filter-options", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const db = createServerSupabase();
  const workspace = await resolveWorkspaceFilter(
    db,
    userId,
    req.query.workspace,
  );
  if (!workspace.ok) return void sendWorkspaceFailure(res, workspace);

  const result = await getProjectFilterOptions(db, {
    userId,
    userEmail,
    workspace: workspace.workspace,
  });
  if (!result.ok) return void sendInternalError(res, result.error);
  res.json(result.body);
}));

// GET /projects/ids (must come before /:projectId routes)
// Lightweight id + owner list for every project matching the current
// filters — backs "select all matching" bulk actions so the client doesn't
// have to page through full project payloads just to collect checkboxes.
projectsRouter.get("/ids", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const db = createServerSupabase();
  const workspace = await resolveWorkspaceFilter(
    db,
    userId,
    req.query.workspace,
  );
  if (!workspace.ok) return void sendWorkspaceFailure(res, workspace);

  const result = await listProjectIds(db, {
    userId,
    userEmail,
    scope: parseProjectScope(req.query.scope),
    searchTerm: normalizeSearchTerm(req.query.search),
    practice: normalizeSearchTerm(req.query.practice),
    ownerUserId: normalizeSearchTerm(req.query.owner_user_id),
    workspace: workspace.workspace,
  });
  if (!result.ok) return void sendInternalError(res, result.error);
  res.json(result.ids);
}));

// GET /projects/:projectId
projectsRouter.get("/:projectId", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await getProjectDetail(db, { projectId, userId, userEmail });
  if (!result.ok) {
    if (result.kind === "db_error")
      return void sendInternalError(res, result.error);
    return void res.status(404).json({ detail: "Project not found" });
  }
  res.json(result.body);
}));

// GET /projects/:projectId/people
// Resolve the creator + every direct grantee to {email, display_name, role}.
// Used by the People modal so the UI can show display names where available,
// tag the current user as "You", and — new here — say what each person can
// actually do.
projectsRouter.get("/:projectId/people", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await getProjectPeople(db, { projectId, userId, userEmail });
  if (!result.ok) {
    if (result.kind === "db_error")
      return void sendInternalError(res, result.error);
    return void res.status(404).json({ detail: "Project not found" });
  }
  res.json(result.body);
}));

// ---------------------------------------------------------------------------
// Direct access grants
// ---------------------------------------------------------------------------
//
// Sharing is an Owner power (`access.manage`). Personal projects use direct
// email grants; organization projects use organization-member overrides.

// Map the access service's refusals onto their status codes. `db_error`
// carries a raw driver message, so it goes out through sendInternalError.
function sendProjectAccessFailure(
  res: Response,
  failure: ProjectAccessFailure,
) {
  if (failure.kind === "db_error")
    return void sendInternalError(res, failure.error);
  const status =
    failure.kind === "not_found" ? 404 : failure.kind === "forbidden" ? 403 : 400;
  res.status(status).json({ detail: failure.detail });
}

// GET /projects/:projectId/access — the grant list, for whoever may manage
// it. This is the management surface: each row carries who granted it and
// when, and its one consumer is the People modal's role pickers, which only
// render for Owners. Serving it at mere reachability let any Viewer — the
// outside-counsel tier — enumerate every recipient, role and grantor on the
// matter.
projectsRouter.get("/:projectId/access", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await listProjectAccess(db, { projectId, userId, userEmail });
  if (!result.ok) return void sendProjectAccessFailure(res, result);
  res.json(result.body);
}));

// POST /projects/:projectId/access — grant or re-role one recipient.
projectsRouter.post("/:projectId/access", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await grantProjectAccess(db, {
    projectId,
    userId,
    userEmail,
    body: (req.body ?? {}) as { email?: unknown; role?: unknown },
  });
  if (!result.ok) return void sendProjectAccessFailure(res, result);
  res.status(201).json(result.grant);
}));

// DELETE /projects/:projectId/access/:email — revoke one recipient.
projectsRouter.delete(
  "/:projectId/access/:email",
  requireAuth,
  asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { projectId } = req.params;
    const db = createServerSupabase();

    const result = await revokeProjectAccess(db, {
      projectId,
      userId,
      userEmail,
      targetEmail: decodeURIComponent(req.params.email),
    });
    if (!result.ok) return void sendProjectAccessFailure(res, result);
    res.status(204).send();
  }),
);

// PATCH /projects/:projectId
projectsRouter.patch("/:projectId", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  if (
    req.body &&
    typeof req.body === "object" &&
    "shared_with" in req.body
  )
    return void res.status(400).json({
      detail:
        "shared_with is no longer supported; use the project access endpoints.",
    });
  const db = createServerSupabase();

  const result = await updateProject(db, {
    projectId,
    userId,
    userEmail,
    body: req.body ?? {},
  });
  if (!result.ok) {
    if (result.kind === "forbidden")
      return void res.status(403).json({ detail: result.detail });
    if (result.kind === "validation")
      return void res.status(400).json({ detail: result.detail });
    if (result.kind === "db_error")
      return void sendInternalError(res, result.error);
    return void res.status(404).json({ detail: "Project not found" });
  }
  res.json(result.body);
}));

// DELETE /projects/:projectId
projectsRouter.delete("/:projectId", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await deleteProject(db, { projectId, userId, userEmail });
  if (!result.ok) {
    if (result.kind === "not_found")
      return void res.status(404).json({ detail: "Project not found" });
    if (result.kind === "forbidden")
      return void res.status(403).json({ detail: result.detail });
    return void sendInternalError(res, result.error);
  }
  res.status(204).send();
}));

// GET /projects/:projectId/documents
projectsRouter.get("/:projectId/documents", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await listProjectDocuments(db, {
    projectId,
    userId,
    userEmail,
  });
  if (!result.ok)
    return void res.status(404).json({ detail: "Project not found" });
  res.json(result.docs);
}));

// GET /projects/:projectId/export — tamper-evident manifest of the project's
// documents: every version with its content_sha256 plus the accept/reject
// trail, under a SHA-256 digest that is Ed25519-signed when the deployment has
// MANIFEST_SIGNING_KEY set. To check an export, recompute a downloaded file's
// SHA-256 and compare, then check the manifest's signature against the key
// served at GET /manifest-signing-key. See the README.
projectsRouter.get(
  "/:projectId/export",
  requireAuth,
  requireMfaIfEnrolled,
  asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { projectId } = req.params;
    const db = createServerSupabase();

    const result = await exportProjectManifest(db, {
      projectId,
      userId,
      userEmail,
    });
    if (!result.ok) {
      if (result.kind === "forbidden")
        return void res.status(404).json({ detail: "Project not found" });
      return void res
        .status(500)
        .json({ detail: "Failed to build project export manifest" });
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${result.filename}"`,
    );
    res.json(result.data);
  }),
);

// POST /projects/:projectId/documents/:documentId — assign or copy existing doc into project
projectsRouter.post(
  "/:projectId/documents/:documentId",
  requireAuth,
  asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { projectId, documentId } = req.params;
    const db = createServerSupabase();

    const result = await assignOrCopyDocument(db, {
      projectId,
      documentId,
      userId,
      userEmail,
    });
    if (!result.ok) {
      switch (result.kind) {
        case "forbidden":
          return void res.status(404).json({ detail: "Project not found" });
        // Seeing the project but not being allowed to organize it is a
        // refusal, not a missing matter.
        case "role_forbidden":
          return void res.status(403).json({ detail: result.detail });
        case "doc_not_found":
          return void res.status(404).json({ detail: "Document not found" });
        case "workspace_mismatch":
          return void res.status(400).json({
            code: DOCUMENT_WORKSPACE_MISMATCH_CODE,
            detail: DOCUMENT_WORKSPACE_MISMATCH_DETAIL,
          });
        case "no_active_version":
          return void res
            .status(404)
            .json({ detail: "Source document has no active version" });
        case "update_failed":
          return void res
            .status(500)
            .json({ detail: "Failed to update document" });
        case "read_failed":
          if (result.error) return void sendInternalError(res, result.error);
          return void res
            .status(500)
            .json({ detail: "Failed to read source document bytes" });
        case "copy_failed":
          return void res
            .status(500)
            .json({ detail: "Failed to copy document" });
        case "db_error":
          return void sendInternalError(res, result.error);
      }
    }
    res.status(result.status).json(result.doc);
  }),
);

// PATCH /projects/:projectId/documents/:documentId — rename a project document
projectsRouter.patch("/:projectId/documents/:documentId", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, documentId } = req.params;
  const db = createServerSupabase();

  const result = await renameProjectDocument(db, {
    projectId,
    documentId,
    userId,
    userEmail,
    filename: req.body?.filename,
  });
  if (!result.ok) {
    if (result.kind === "role_forbidden")
      return void res.status(403).json({ detail: result.detail });
    if (result.kind === "forbidden")
      return void res.status(404).json({ detail: "Project not found" });
    if (result.kind === "doc_not_found")
      return void res.status(404).json({ detail: "Document not found" });
    if (result.kind === "db_error")
      return void sendInternalError(res, result.error);
    return void res.status(400).json({ detail: result.detail });
  }
  res.json(result.doc);
}));

// GET /projects/:projectId/chats — every assistant chat under this project
// (any author with project access). Used by the project page's chat tab so
// it doesn't have to filter the global GET /chat list. Since 20260902_05 the
// global list shows these too (its predicate matches ensureChatAccess), so
// this endpoint is a convenience scoping, not the only way to find them.
projectsRouter.get("/:projectId/chats", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const db = createServerSupabase();

  const result = await listProjectChats(db, { projectId, userId, userEmail });
  if (!result.ok) {
    if (result.kind === "forbidden")
      return void res.status(404).json({ detail: "Project not found" });
    return void sendInternalError(res, result.error);
  }
  res.json(result.chats);
}));

// ── Folder routes ─────────────────────────────────────────────────────────────

// POST /projects/:projectId/folder-paths/resolve
projectsRouter.post(
  "/:projectId/folder-paths/resolve",
  requireAuth,
  asyncRoute(async (req, res) => {
    const userId = res.locals.userId as string;
    const userEmail = res.locals.userEmail as string | undefined;
    const { projectId } = req.params;
    const body = req.body as {
      base_folder_id?: string | null;
      segments?: unknown;
      conflict_resolution?: unknown;
    };

    const db = createServerSupabase();
    const result = await resolveProjectFolderPath(db, {
      projectId,
      userId,
      userEmail,
      body,
    });
    if (!result.ok) {
      if (result.kind === "invalid_path")
        return void res.status(400).json({ detail: "Invalid folder path" });
      if (result.kind === "role_forbidden")
        return void res.status(403).json({ detail: result.detail });
      if (result.kind === "forbidden")
        return void res.status(404).json({ detail: "Project not found" });
      if (result.kind === "parent_not_found")
        return void res.status(404).json({ detail: "Parent folder not found" });
      return void res.status(500).json({
        detail: "Could not prepare this folder upload. Please try again.",
      });
    }
    res.json(result.data);
  }),
);

// POST /projects/:projectId/folders
projectsRouter.post("/:projectId/folders", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId } = req.params;
  const { name, parent_folder_id } = req.body as { name: string; parent_folder_id?: string | null };
  if (typeof name !== "string" || !name.trim()) return void res.status(400).json({ detail: "name is required" });

  const db = createServerSupabase();
  const result = await createProjectFolder(db, {
    projectId,
    userId,
    userEmail,
    name,
    parent_folder_id,
  });
  if (!result.ok) {
    if (result.kind === "validation")
      return void res.status(400).json({ detail: result.detail });
    if (result.kind === "role_forbidden")
      return void res.status(403).json({ detail: result.detail });
    if (result.kind === "forbidden")
      return void res.status(404).json({ detail: "Project not found" });
    if (result.kind === "parent_not_found")
      return void res.status(404).json({ detail: "Parent folder not found" });
    return void sendInternalError(res, result.error);
  }
  res.status(201).json(result.folder);
}));

// PATCH /projects/:projectId/folders/:folderId
projectsRouter.patch("/:projectId/folders/:folderId", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, folderId } = req.params;
  const body = req.body as { name?: string; parent_folder_id?: string | null };
  const db = createServerSupabase();

  const result = await updateProjectFolder(db, {
    projectId,
    folderId,
    userId,
    userEmail,
    body,
  });
  if (!result.ok) {
    if (result.kind === "validation")
      return void res.status(400).json({ detail: result.detail });
    if (result.kind === "role_forbidden")
      return void res.status(403).json({ detail: result.detail });
    if (result.kind === "forbidden")
      return void res.status(404).json({ detail: "Project not found" });
    if (result.kind === "parent_not_found")
      return void res.status(404).json({ detail: "Parent folder not found" });
    if (result.kind === "cycle")
      return void res
        .status(400)
        .json({ detail: "Cannot move a folder into itself or a descendant" });
    return void res.status(404).json({ detail: "Folder not found" });
  }
  res.json(result.folder);
}));

// DELETE /projects/:projectId/folders/:folderId
projectsRouter.delete("/:projectId/folders/:folderId", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, folderId } = req.params;
  const db = createServerSupabase();

  const result = await deleteProjectFolder(db, {
    projectId,
    folderId,
    userId,
    userEmail,
  });
  if (!result.ok) {
    if (result.kind === "role_forbidden")
      return void res.status(403).json({ detail: result.detail });
    if (result.kind === "forbidden")
      return void res.status(404).json({ detail: "Project not found" });
    if (result.kind === "not_found")
      return void res.status(404).json({ detail: "Folder not found" });
    return void sendInternalError(res, result.error);
  }
  res.status(204).send();
}));

// PATCH /projects/:projectId/documents/:documentId/folder — move doc to a folder
projectsRouter.patch("/:projectId/documents/:documentId/folder", requireAuth, asyncRoute(async (req, res) => {
  const userId = res.locals.userId as string;
  const userEmail = res.locals.userEmail as string | undefined;
  const { projectId, documentId } = req.params;
  const { folder_id } = req.body as { folder_id: string | null };
  const db = createServerSupabase();

  const result = await moveProjectDocument(db, {
    projectId,
    documentId,
    userId,
    userEmail,
    folder_id,
  });
  if (!result.ok) {
    if (result.kind === "role_forbidden")
      return void res.status(403).json({ detail: result.detail });
    if (result.kind === "forbidden")
      return void res.status(404).json({ detail: "Project not found" });
    if (result.kind === "folder_not_found")
      return void res.status(404).json({ detail: "Folder not found" });
    return void res.status(404).json({ detail: "Document not found" });
  }
  res.json(result.doc);
}));

projectsRouter.use(routerErrorHandler("[projects]"));
