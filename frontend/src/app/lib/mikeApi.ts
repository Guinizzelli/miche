/**
 * Michelle API client — all requests to the Node.js backend.
 * Attaches the Supabase auth token for user authentication.
 */

import { supabase } from "@/lib/supabase";
import type {
    AssistantEvent,
    MikeChat,
    MikeChatDetailOut,
    MikeCitationAnnotation,
    MikeDocument,
    MikeFolder,
    MikeMessage,
    MikeProject,
    ProjectNote,
    ProjectNoteTemplate,
    MikeWorkflow,
    AutomationGenerateResult,
    AutomationVariable,
    DocxAnalysisTemplate,
    HtmlTemplateDocument,
    TabularReview,
    TabularReviewDetailOut,
    WorkflowRun,
} from "@/app/components/shared/types";

// Server-side shape before mapping
interface ServerMessage {
    id: string;
    chat_id: string;
    role: "user" | "assistant";
    content: string | AssistantEvent[] | null;
    files?: { filename: string; document_id?: string }[] | null;
    workflow?: { id: string; title: string } | null;
    annotations?: MikeCitationAnnotation[] | null;
    created_at: string;
}
interface ServerChatDetailOut {
    chat: MikeChat;
    messages: ServerMessage[];
}

const API_BASE =
    process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001";

async function getAuthHeader(): Promise<Record<string, string>> {
    const {
        data: { session },
    } = await supabase.auth.getSession();
    if (!session?.access_token) return {};
    return { Authorization: `Bearer ${session.access_token}` };
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
    const authHeaders = await getAuthHeader();
    const { headers: initHeaders, ...restInit } = init ?? {};
    const response = await fetch(`${API_BASE}${path}`, {
        cache: "no-store",
        ...restInit,
        headers: {
            Accept: "application/json",
            ...authHeaders,
            ...(initHeaders as Record<string, string> | undefined),
        },
    });

    if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || `API error: ${response.status}`);
    }

    if (
        response.status === 204 ||
        response.headers.get("content-length") === "0"
    ) {
        return undefined as T;
    }

    return (await response.json()) as T;
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export async function listProjects(): Promise<MikeProject[]> {
    return apiRequest<MikeProject[]>("/projects");
}

export async function createProject(
    name: string,
    cm_number?: string,
    shared_with?: string[],
): Promise<MikeProject> {
    return apiRequest<MikeProject>("/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, cm_number, shared_with }),
    });
}

export async function deleteAccount(): Promise<void> {
    return apiRequest<void>("/user/account", { method: "DELETE" });
}

export interface UserProfile {
    displayName: string | null;
    organisation: string | null;
    messageCreditsUsed: number;
    creditsResetDate: string;
    creditsRemaining: number;
    tier: string;
    tabularModel: string;
    apiKeyStatus: ApiKeyStatus;
}

export async function getUserProfile(): Promise<UserProfile> {
    return apiRequest<UserProfile>("/user/profile");
}

export async function updateUserProfile(payload: {
    displayName?: string | null;
    organisation?: string | null;
    tabularModel?: string;
}): Promise<UserProfile> {
    return apiRequest<UserProfile>("/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export type ApiKeyProvider =
    | "claude"
    | "gemini"
    | "openai"
    | "minimax"
    | "deepseek";
export type ApiKeySource = "user" | "env" | null;
export type ApiKeyState = Record<
    ApiKeyProvider,
    {
        configured: boolean;
        source: ApiKeySource;
    }
>;

export type ApiKeyStatus = Record<ApiKeyProvider, boolean> & {
    sources?: Partial<Record<ApiKeyProvider, ApiKeySource>>;
};

export async function getApiKeyStatus(): Promise<ApiKeyStatus> {
    return apiRequest<ApiKeyStatus>("/user/api-keys");
}

export async function saveApiKey(
    provider: ApiKeyProvider,
    apiKey: string | null,
): Promise<ApiKeyStatus> {
    return apiRequest<ApiKeyStatus>(`/user/api-keys/${provider}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: apiKey }),
    });
}

export async function getProject(projectId: string): Promise<MikeProject> {
    return apiRequest<MikeProject>(`/projects/${projectId}`);
}

export async function updateProject(
    projectId: string,
    payload: {
        name?: string;
        cm_number?: string;
        shared_with?: string[];
    },
): Promise<MikeProject> {
    return apiRequest<MikeProject>(`/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function deleteProject(projectId: string): Promise<void> {
    await apiRequest(`/projects/${projectId}`, { method: "DELETE" });
}

export interface ProjectPeople {
    owner: {
        user_id: string;
        email: string | null;
        display_name: string | null;
    };
    members: { email: string; display_name: string | null }[];
}

export async function getProjectPeople(
    projectId: string,
): Promise<ProjectPeople> {
    return apiRequest<ProjectPeople>(`/projects/${projectId}/people`);
}

// ---------------------------------------------------------------------------
// Project Notes
// ---------------------------------------------------------------------------

export async function listProjectNotes(
    projectId: string,
): Promise<ProjectNote[]> {
    return apiRequest<ProjectNote[]>(`/projects/${projectId}/notes`);
}

export async function createProjectNote(payload: {
    projectId: string;
    title: string;
    template: ProjectNoteTemplate;
    prompt: string;
    source_document_ids: string[];
    typst_template_document_id?: string | null;
    model?: string;
}): Promise<{ note: ProjectNote; compile_error: string | null }> {
    const { projectId, ...body } = payload;
    return apiRequest(`/projects/${projectId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

export async function updateProjectNote(payload: {
    projectId: string;
    noteId: string;
    title?: string;
    typst_source?: string;
}): Promise<{ note: ProjectNote; compile_error: string | null }> {
    const { projectId, noteId, ...body } = payload;
    return apiRequest(`/projects/${projectId}/notes/${noteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

export async function fetchProjectNotePdfBlob(payload: {
    projectId: string;
    noteId: string;
}): Promise<Blob> {
    const authHeaders = await getAuthHeader();
    const response = await fetch(
        `${API_BASE}/projects/${payload.projectId}/notes/${payload.noteId}/pdf`,
        {
            cache: "no-store",
            headers: {
                ...authHeaders,
            },
        },
    );
    if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || `API error: ${response.status}`);
    }
    return response.blob();
}

export async function deleteProjectNote(
    projectId: string,
    noteId: string,
): Promise<void> {
    await apiRequest(`/projects/${projectId}/notes/${noteId}`, {
        method: "DELETE",
    });
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

export async function createProjectFolder(
    projectId: string,
    name: string,
    parentFolderId?: string | null,
): Promise<MikeFolder> {
    return apiRequest<MikeFolder>(`/projects/${projectId}/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            name,
            parent_folder_id: parentFolderId ?? null,
        }),
    });
}

export async function renameProjectFolder(
    projectId: string,
    folderId: string,
    name: string,
): Promise<MikeFolder> {
    return apiRequest<MikeFolder>(
        `/projects/${projectId}/folders/${folderId}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name }),
        },
    );
}

export async function deleteProjectFolder(
    projectId: string,
    folderId: string,
): Promise<void> {
    await apiRequest(`/projects/${projectId}/folders/${folderId}`, {
        method: "DELETE",
    });
}

export async function moveSubfolderToFolder(
    projectId: string,
    folderId: string,
    parentFolderId: string | null,
): Promise<MikeFolder> {
    return apiRequest<MikeFolder>(
        `/projects/${projectId}/folders/${folderId}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ parent_folder_id: parentFolderId }),
        },
    );
}

export async function moveDocumentToFolder(
    projectId: string,
    documentId: string,
    folderId: string | null,
): Promise<MikeDocument> {
    return apiRequest<MikeDocument>(
        `/projects/${projectId}/documents/${documentId}/folder`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ folder_id: folderId }),
        },
    );
}

export async function addDocumentToProject(
    projectId: string,
    documentId: string,
): Promise<MikeDocument> {
    return apiRequest<MikeDocument>(
        `/projects/${projectId}/documents/${documentId}`,
        { method: "POST" },
    );
}

export interface MikeDocumentVersion {
    id: string;
    version_number: number | null;
    source: string;
    created_at: string;
    display_name: string | null;
}

export async function listDocumentVersions(documentId: string): Promise<{
    current_version_id: string | null;
    versions: MikeDocumentVersion[];
}> {
    return apiRequest(`/single-documents/${documentId}/versions`);
}

export async function uploadDocumentVersion(
    documentId: string,
    file: File,
    displayName?: string,
): Promise<MikeDocumentVersion> {
    const authHeaders = await getAuthHeader();
    const form = new FormData();
    form.append("file", file);
    if (displayName) form.append("display_name", displayName);
    const response = await fetch(
        `${API_BASE}/single-documents/${documentId}/versions`,
        {
            method: "POST",
            headers: { ...authHeaders },
            body: form,
        },
    );
    if (!response.ok) throw new Error(await response.text());
    return response.json() as Promise<MikeDocumentVersion>;
}

export async function renameDocumentVersion(
    documentId: string,
    versionId: string,
    displayName: string | null,
): Promise<MikeDocumentVersion> {
    return apiRequest<MikeDocumentVersion>(
        `/single-documents/${documentId}/versions/${versionId}`,
        {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ display_name: displayName }),
        },
    );
}

export async function uploadProjectDocument(
    projectId: string,
    file: File,
): Promise<MikeDocument> {
    const authHeaders = await getAuthHeader();
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(
        `${API_BASE}/projects/${projectId}/documents`,
        {
            method: "POST",
            headers: { ...authHeaders },
            body: form,
        },
    );
    if (!response.ok) throw new Error(await response.text());
    return response.json() as Promise<MikeDocument>;
}

export async function listProjectHtmlTemplates(projectId: string): Promise<HtmlTemplateDocument[]> {
    return apiRequest<HtmlTemplateDocument[]>(
        `/projects/${encodeURIComponent(projectId)}/html-templates`,
    );
}

export async function uploadStandaloneDocument(
    file: File,
): Promise<MikeDocument> {
    const authHeaders = await getAuthHeader();
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(`${API_BASE}/single-documents`, {
        method: "POST",
        headers: { ...authHeaders },
        body: form,
    });
    if (!response.ok) throw new Error(await response.text());
    return response.json() as Promise<MikeDocument>;
}

export async function listStandaloneDocuments(): Promise<MikeDocument[]> {
    return apiRequest<MikeDocument[]>("/single-documents");
}

export async function deleteDocument(documentId: string): Promise<void> {
    await apiRequest(`/single-documents/${documentId}`, { method: "DELETE" });
}

export async function getDocumentUrl(
    documentId: string,
    versionId?: string | null,
): Promise<{ url: string; filename: string; version_id: string | null }> {
    const qs = versionId ? `?version_id=${encodeURIComponent(versionId)}` : "";
    return apiRequest(`/single-documents/${documentId}/url${qs}`);
}

export async function downloadDocumentsZip(
    documentIds: string[],
): Promise<Blob> {
    const authHeaders = await getAuthHeader();
    const response = await fetch(`${API_BASE}/single-documents/download-zip`, {
        method: "POST",
        cache: "no-store",
        headers: {
            "Content-Type": "application/json",
            ...authHeaders,
        },
        body: JSON.stringify({ document_ids: documentIds }),
    });
    if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || `API error: ${response.status}`);
    }
    return response.blob();
}

export async function downloadGeneratedFile(downloadUrl: string): Promise<Blob> {
    const authHeaders = await getAuthHeader();
    const response = await fetch(`${API_BASE}${downloadUrl}`, {
        headers: {
            ...authHeaders,
        },
    });
    if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || `API error: ${response.status}`);
    }
    return response.blob();
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export async function createChat(payload?: {
    project_id?: string;
}): Promise<{ id: string }> {
    return apiRequest<{ id: string }>("/chat/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload ?? {}),
    });
}

export async function listChats(): Promise<MikeChat[]> {
    return apiRequest<MikeChat[]>("/chat");
}

export async function listProjectChats(projectId: string): Promise<MikeChat[]> {
    return apiRequest<MikeChat[]>(`/projects/${projectId}/chats`);
}

export async function getChat(chatId: string): Promise<MikeChatDetailOut> {
    const raw = await apiRequest<ServerChatDetailOut>(`/chat/${chatId}`);
    const messages: MikeMessage[] = raw.messages.map((m) => {
        if (m.role === "user") {
            return {
                role: "user",
                content: typeof m.content === "string" ? m.content : "",
                files: m.files ?? undefined,
                workflow: m.workflow ?? undefined,
            };
        }
        const events = Array.isArray(m.content)
            ? (m.content as AssistantEvent[])
            : undefined;
        return {
            role: "assistant",
            content:
                events
                    ?.filter((e) => e.type === "content")
                    .map((e) => (e as { type: "content"; text: string }).text)
                    .join("") ?? "",
            annotations: m.annotations ?? undefined,
            events,
        };
    });
    return { chat: raw.chat, messages };
}

export async function renameChat(chatId: string, title: string): Promise<void> {
    await apiRequest(`/chat/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
    });
}

export async function deleteChat(chatId: string): Promise<void> {
    await apiRequest(`/chat/${chatId}`, { method: "DELETE" });
}

export async function clearChatHistory(): Promise<{ deleted: number }> {
    return apiRequest<{ deleted: number }>("/chat/history", {
        method: "DELETE",
    });
}

export async function generateChatTitle(
    chatId: string,
    message: string,
): Promise<{ title: string }> {
    return apiRequest<{ title: string }>(`/chat/${chatId}/generate-title`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
    });
}

export async function streamChat(payload: {
    messages: {
        role: string;
        content: string;
        files?: { filename: string; document_id?: string }[];
        workflow?: { id: string; title: string };
    }[];
    chat_id?: string;
    project_id?: string;
    model?: string;
    system_prompt_language?: "en" | "fr";
    structured_docx?: boolean;
    docx_edit_mode?: "standard" | "two_pass";
    docx_technical_prompt?: string;
    docx_router_enabled?: boolean;
    docx_router_char_limit?: number;
    docx_router_model_mode?: "same" | "custom";
    docx_router_model?: string | null;
    signal?: AbortSignal;
}): Promise<Response> {
    const { signal, ...body } = payload;
    const authHeaders = await getAuthHeader();
    return fetch(`${API_BASE}/chat`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            ...authHeaders,
        },
        body: JSON.stringify(body),
        signal,
    });
}

type StreamChatMessage = {
    role: string;
    content: string;
    files?: { filename: string; document_id?: string }[];
    workflow?: { id: string; title: string };
};

export async function streamProjectChat(payload: {
    projectId: string;
    messages: StreamChatMessage[];
    chat_id?: string;
    model?: string;
    displayed_doc?: { filename: string; document_id: string };
    attached_documents?: { filename: string; document_id: string }[];
    system_prompt_language?: "en" | "fr";
    structured_docx?: boolean;
    docx_edit_mode?: "standard" | "two_pass";
    docx_technical_prompt?: string;
    docx_router_enabled?: boolean;
    docx_router_char_limit?: number;
    docx_router_model_mode?: "same" | "custom";
    docx_router_model?: string | null;
    signal?: AbortSignal;
}): Promise<Response> {
    const { projectId, signal, ...body } = payload;
    const authHeaders = await getAuthHeader();
    return fetch(`${API_BASE}/projects/${projectId}/chat`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            ...authHeaders,
        },
        body: JSON.stringify(body),
        signal,
    });
}

// ---------------------------------------------------------------------------
// Tabular Review
// ---------------------------------------------------------------------------

export async function listTabularReviews(
    projectId?: string,
): Promise<TabularReview[]> {
    const qs = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
    return apiRequest<TabularReview[]>(`/tabular-review${qs}`);
}

export async function createTabularReview(payload: {
    title?: string;
    document_ids: string[];
    columns_config: { index: number; name: string; prompt: string }[];
    workflow_id?: string;
    project_id?: string;
}): Promise<TabularReview> {
    return apiRequest<TabularReview>("/tabular-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function getTabularReview(
    reviewId: string,
): Promise<TabularReviewDetailOut> {
    return apiRequest<TabularReviewDetailOut>(`/tabular-review/${reviewId}`);
}

export async function updateTabularReview(
    reviewId: string,
    payload: {
        title?: string;
        columns_config?: { index: number; name: string; prompt: string }[];
        document_ids?: string[];
        project_id?: string | null;
        shared_with?: string[];
    },
): Promise<TabularReview> {
    return apiRequest<TabularReview>(`/tabular-review/${reviewId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function getTabularReviewPeople(
    reviewId: string,
): Promise<ProjectPeople> {
    return apiRequest<ProjectPeople>(`/tabular-review/${reviewId}/people`);
}

export async function generateTabularColumnPrompt(
    title: string,
    options?: { format?: string; documentName?: string; tags?: string[] },
): Promise<{ prompt: string; source: "preset" | "llm" | "fallback" }> {
    return apiRequest<{
        prompt: string;
        source: "preset" | "llm" | "fallback";
    }>("/tabular-review/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            title,
            format: options?.format,
            documentName: options?.documentName,
            tags: options?.tags,
        }),
    });
}

export async function uploadReviewDocument(
    reviewId: string,
    file: File,
    options?: {
        projectId?: string;
        documentIds?: string[];
        columnsConfig?: { index: number; name: string; prompt: string }[];
    },
): Promise<MikeDocument> {
    const uploaded = options?.projectId
        ? await uploadProjectDocument(options.projectId, file)
        : await uploadStandaloneDocument(file);

    await updateTabularReview(reviewId, {
        columns_config: options?.columnsConfig,
        document_ids: [...(options?.documentIds ?? []), uploaded.id],
    });

    return uploaded;
}

export async function deleteTabularReview(reviewId: string): Promise<void> {
    await apiRequest(`/tabular-review/${reviewId}`, { method: "DELETE" });
}

export async function streamTabularGeneration(
    reviewId: string,
): Promise<Response> {
    const authHeaders = await getAuthHeader();
    return fetch(`${API_BASE}/tabular-review/${reviewId}/generate`, {
        method: "POST",
        headers: { ...authHeaders },
    });
}

export async function streamTabularChat(
    reviewId: string,
    messages: { role: string; content: string }[],
    chat_id?: string | null,
    signal?: AbortSignal,
    context?: { reviewTitle?: string | null; projectName?: string | null },
): Promise<Response> {
    const authHeaders = await getAuthHeader();
    return fetch(`${API_BASE}/tabular-review/${reviewId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
            messages,
            chat_id: chat_id ?? undefined,
            review_title: context?.reviewTitle ?? undefined,
            project_name: context?.projectName ?? undefined,
        }),
        signal: signal ?? undefined,
    });
}

export interface TRCitationAnnotation {
    type: "tabular_citation";
    ref: number;
    col_index: number;
    row_index: number;
    col_name: string;
    doc_name: string;
    quote: string;
}

interface RawTRMessage {
    id: string;
    chat_id: string;
    role: "user" | "assistant";
    content: string | AssistantEvent[] | null;
    annotations?: TRCitationAnnotation[] | null;
    created_at: string;
}

export interface TRDisplayMessage {
    role: "user" | "assistant";
    content: string;
    events?: AssistantEvent[];
    annotations?: TRCitationAnnotation[];
}

export interface TRChat {
    id: string;
    title: string | null;
    created_at: string;
    updated_at: string;
}

export function mapTRMessages(raw: RawTRMessage[]): TRDisplayMessage[] {
    return raw.map((m) => {
        if (m.role === "user") {
            return {
                role: "user" as const,
                content: typeof m.content === "string" ? m.content : "",
            };
        }
        const events = Array.isArray(m.content)
            ? (m.content as AssistantEvent[])
            : undefined;
        const content =
            events
                ?.filter((e) => e.type === "content")
                .map((e) => (e as { type: "content"; text: string }).text)
                .join("") ?? "";
        return {
            role: "assistant" as const,
            content,
            events,
            annotations: m.annotations ?? undefined,
        };
    });
}

export async function getTabularChats(reviewId: string): Promise<TRChat[]> {
    return apiRequest<TRChat[]>(`/tabular-review/${reviewId}/chats`);
}

export async function getTabularChatMessages(
    reviewId: string,
    chatId: string,
): Promise<RawTRMessage[]> {
    return apiRequest<RawTRMessage[]>(
        `/tabular-review/${reviewId}/chats/${chatId}/messages`,
    );
}

export async function deleteTabularChat(
    reviewId: string,
    chatId: string,
): Promise<void> {
    await apiRequest(`/tabular-review/${reviewId}/chats/${chatId}`, {
        method: "DELETE",
    });
}

export async function regenerateTabularCell(
    reviewId: string,
    documentId: string,
    columnIndex: number,
): Promise<{
    summary: string;
    flag: "green" | "grey" | "yellow" | "red";
    reasoning: string;
}> {
    return apiRequest(`/tabular-review/${reviewId}/regenerate-cell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            document_id: documentId,
            column_index: columnIndex,
        }),
    });
}

export async function clearTabularCells(
    reviewId: string,
    documentIds: string[],
): Promise<void> {
    await apiRequest(`/tabular-review/${reviewId}/clear-cells`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document_ids: documentIds }),
    });
}

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

type WorkflowType = MikeWorkflow["type"];

export async function listWorkflows(
    type: WorkflowType,
): Promise<MikeWorkflow[]> {
    return apiRequest<MikeWorkflow[]>(`/workflows?type=${type}`);
}

export async function getWorkflow(workflowId: string): Promise<MikeWorkflow> {
    return apiRequest<MikeWorkflow>(`/workflows/${workflowId}`);
}

export async function createWorkflow(payload: {
    title: string;
    type: "assistant" | "tabular" | "flow" | "automation";
    prompt_md?: string;
    columns_config?: { index: number; name: string; prompt: string }[];
    flow_config?: unknown;
    practice?: string | null;
}): Promise<MikeWorkflow> {
    return apiRequest<MikeWorkflow>("/workflows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function updateWorkflow(
    workflowId: string,
    payload: {
        title?: string;
        prompt_md?: string;
        columns_config?: { index: number; name: string; prompt: string }[];
        flow_config?: unknown;
        practice?: string | null;
    },
): Promise<MikeWorkflow> {
    return apiRequest<MikeWorkflow>(`/workflows/${workflowId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function mapWorkflowToPipelex(payload: {
    workflowId: string;
    flow_config: unknown;
}): Promise<{
    ok: boolean;
    method: string;
    methodPath: string;
    stdout: string;
    stderr: string;
    error?: string;
}> {
    return apiRequest(`/workflows/${payload.workflowId}/pipelex-map`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ flow_config: payload.flow_config }),
    });
}

export async function generateWorkflowWithPipelex(payload: {
    workflowId: string;
    prompt: string;
    model?: string;
    allowed_tools?: string[];
    docx_template_id?: string;
    html_template_document_id?: string;
    html_template_project_id?: string;
    html_template_zone_mapping?: Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;
}): Promise<{
    flow_config: unknown;
    pipelex: {
        ok: boolean;
        method: string;
        methodPath: string;
        stdout: string;
        stderr: string;
        error?: string;
    };
}> {
    return apiRequest(`/workflows/${payload.workflowId}/pipelex-generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            prompt: payload.prompt,
            model: payload.model,
            allowed_tools: payload.allowed_tools,
            docx_template_id: payload.docx_template_id,
            html_template_document_id: payload.html_template_document_id,
            html_template_project_id: payload.html_template_project_id,
            html_template_zone_mapping: payload.html_template_zone_mapping,
        }),
    });
}

export async function editWorkflowWithPipelex(payload: {
    workflowId: string;
    instruction?: string;
    method?: string;
    flow_config?: unknown;
    model?: string;
    preview_only?: boolean;
    allowed_tools?: string[];
    docx_template_id?: string;
    html_template_document_id?: string;
    html_template_project_id?: string;
    html_template_zone_mapping?: Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;
}): Promise<{
    flow_config: unknown;
    current_method?: string;
    pipelex: {
        ok: boolean;
        method: string;
        methodPath: string;
        stdout: string;
        stderr: string;
        error?: string;
    };
}> {
    return apiRequest(`/workflows/${payload.workflowId}/pipelex-edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            instruction: payload.instruction,
            method: payload.method,
            flow_config: payload.flow_config,
            model: payload.model,
            preview_only: payload.preview_only,
            allowed_tools: payload.allowed_tools,
            docx_template_id: payload.docx_template_id,
            html_template_document_id: payload.html_template_document_id,
            html_template_project_id: payload.html_template_project_id,
            html_template_zone_mapping: payload.html_template_zone_mapping,
        }),
    });
}

export type PipelexModelAuditItem = {
    pipe_id: string;
    description: string;
    current_model: string;
    suggested_model: string;
    risk_level: "low" | "medium" | "high";
    reason: string;
    apply: boolean;
};

export async function auditWorkflowPipelexModels(payload: {
    workflowId: string;
    flow_config?: unknown;
    model?: string;
}): Promise<{
    source: "api" | "heuristic";
    audit_model: string;
    method: string;
    items: PipelexModelAuditItem[];
    summary: {
        total_pipes: number;
        proposed_changes: number;
        auto_apply_changes: number;
        current_models: string[];
        suggested_models: string[];
    };
}> {
    return apiRequest(`/workflows/${payload.workflowId}/pipelex-model-audit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            flow_config: payload.flow_config,
            model: payload.model,
        }),
    });
}

export async function autoMapWorkflowHtmlZones(payload: {
    workflowId: string;
    flow_config?: unknown;
    html_template_document_id?: string;
    html_template_project_id?: string;
    current_mapping?: Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;
    canvas_prompt?: string;
}): Promise<{
    model: string;
    mapping: Record<string, { role: string; format: string; instruction?: string; disabled?: boolean }>;
    notes?: string;
    screenshot_data_url?: string;
}> {
    return apiRequest(`/workflows/${payload.workflowId}/html-zone-mapping-auto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            flow_config: payload.flow_config,
            html_template_document_id: payload.html_template_document_id,
            html_template_project_id: payload.html_template_project_id,
            current_mapping: payload.current_mapping,
            canvas_prompt: payload.canvas_prompt,
        }),
    });
}

export async function applyWorkflowPipelexModels(payload: {
    workflowId: string;
    flow_config?: unknown;
    changes: { pipe_id: string; model: string }[];
}): Promise<{
    flow_config: unknown;
    pipelex: {
        ok: boolean;
        method: string;
        methodPath: string;
        stdout: string;
        stderr: string;
        error?: string;
    };
}> {
    return apiRequest(`/workflows/${payload.workflowId}/pipelex-model-apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            flow_config: payload.flow_config,
            changes: payload.changes,
        }),
    });
}

export async function renderWorkflowHtmlTemplate(payload: {
    project_id: string;
    template_document_id: string;
    data_json: Record<string, unknown> | string;
    output_title?: string;
    save_to_project?: boolean;
}): Promise<{
    filename: string;
    html: string;
    document_id?: string;
    version_id?: string;
    version_number?: number | null;
    download_url?: string;
}> {
    return apiRequest("/workflows/render-html-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function convertWorkflowHtmlToPdf(payload: {
    html: string;
    filename?: string;
}): Promise<{ filename: string; mime_type: string; base64: string; bytes: number }> {
    return apiRequest("/workflows/html-to-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function listDocxAnalysisTemplates(): Promise<DocxAnalysisTemplate[]> {
    return apiRequest<DocxAnalysisTemplate[]>("/docx-analysis-templates");
}

export async function generateDocxAnalysisTemplate(payload: {
    prompt: string;
    model?: string;
}): Promise<DocxAnalysisTemplate> {
    return apiRequest<DocxAnalysisTemplate>("/docx-analysis-templates/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function iterateDocxAnalysisTemplate(payload: {
    templateId: string;
    template?: DocxAnalysisTemplate;
    instruction: string;
    model?: string;
}): Promise<DocxAnalysisTemplate> {
    return apiRequest<DocxAnalysisTemplate>(
        `/docx-analysis-templates/${payload.templateId}/iterate`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                template: payload.template,
                instruction: payload.instruction,
                model: payload.model,
            }),
        },
    );
}

export async function previewDocxAnalysisTemplate(payload: {
    templateId: string;
    template?: DocxAnalysisTemplate;
    sample_data?: Record<string, unknown>;
}): Promise<{ sections: unknown[] }> {
    return apiRequest<{ sections: unknown[] }>(
        `/docx-analysis-templates/${payload.templateId}/preview`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                template: payload.template,
                sample_data: payload.sample_data,
            }),
        },
    );
}

export async function saveDocxAnalysisTemplate(payload: {
    templateId: string;
    template: DocxAnalysisTemplate;
}): Promise<DocxAnalysisTemplate> {
    return apiRequest<DocxAnalysisTemplate>(
        `/docx-analysis-templates/${payload.templateId}/save`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ template: payload.template }),
        },
    );
}

export type AtelierMoodboardImage = {
    id: string;
    label: string;
    title?: string;
    direction_id?: string;
    data_url: string;
    revised_prompt?: string | null;
};

export async function generateAtelierStyleMoodboard(payload: {
    prompt: string;
    notes?: string;
    count?: number;
    image_model?: string;
    image_quality?: "low" | "medium" | "high";
    output_format?: string;
    strong_randomization?: boolean;
}): Promise<{ images: AtelierMoodboardImage[] }> {
    return apiRequest<{ images: AtelierMoodboardImage[] }>("/atelier/style-moodboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function optimizeAtelierPrompt(payload: {
    prompt?: string;
    notes?: string;
    target?: "prompt" | "notes" | "both";
    model?: string;
}): Promise<{ prompt: string; notes: string; model: string }> {
    return apiRequest<{ prompt: string; notes: string; model: string }>("/atelier/optimize-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function generateAtelierTestDocx(payload: {
    style_title: string;
    profile?: Record<string, unknown>;
    selected_image_data_url?: string;
    selected_direction_id?: string;
    prompt?: string;
    notes?: string;
}): Promise<{ filename: string; mime_type: string; base64: string; style_profile?: Record<string, unknown> }> {
    return apiRequest<{ filename: string; mime_type: string; base64: string; style_profile?: Record<string, unknown> }>("/atelier/test-docx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function generateAtelierDocwowDocx(payload: {
    style_title: string;
    html: string;
}): Promise<{ filename: string; mime_type: string; base64: string; bytes?: number; canonical_html?: string }> {
    return apiRequest<{ filename: string; mime_type: string; base64: string; bytes?: number; canonical_html?: string }>("/atelier/test-docx-docwow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function generateAtelierDocwowHtmlFromImage(payload: {
    selected_image_data_url: string;
    prompt?: string;
    notes?: string;
    direction_title?: string;
    moodboard_prompt?: string;
    output_format?: string;
    add_variables?: boolean;
}): Promise<{ html: string; variables?: { escaped: string[]; raw: string[] }; zones?: unknown[] }> {
    return apiRequest<{ html: string; variables?: { escaped: string[]; raw: string[] }; zones?: unknown[] }>("/atelier/docwow-html-from-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function templateizeAtelierHtml(payload: {
    html: string;
    source?: "image" | "prompt" | "html";
    image_data_url?: string;
}): Promise<{ html: string; variables?: { escaped: string[]; raw: string[] }; zones?: unknown[] }> {
    return apiRequest<{ html: string; variables?: { escaped: string[]; raw: string[] }; zones?: unknown[] }>("/atelier/templateize-html", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function editAtelierHtml(payload: {
    html: string;
    prompt: string;
    preserve_variables?: boolean;
    output_format?: string;
}): Promise<{ html: string; variables?: { escaped: string[]; raw: string[] }; zones?: unknown[] }> {
    return apiRequest<{ html: string; variables?: { escaped: string[]; raw: string[] }; zones?: unknown[] }>("/atelier/edit-html", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function applyAtelierDocumentFont(payload: {
    html: string;
    font: "latex" | "academic" | "editorial" | "premium";
}): Promise<{ html: string; font: string }> {
    return apiRequest<{ html: string; font: string }>("/atelier/apply-font", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function checkAtelierHtmlTemplate(payload: {
    html: string;
}): Promise<{
    variables: { escaped: string[]; raw: string[] };
    zones?: unknown[];
    has_mike_zones?: boolean;
    has_mike_variables: boolean;
    unknown_variables: string[];
    is_standard: boolean;
}> {
    return apiRequest("/atelier/check-html-template", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export type CanvasToolRegistryItem = {
    id: string;
    label: string;
    executable: boolean;
    instruction: string;
};

export async function listCanvasTools(): Promise<CanvasToolRegistryItem[]> {
    return apiRequest<CanvasToolRegistryItem[]>("/workflows/canvas-tools");
}

export async function deleteWorkflow(workflowId: string): Promise<void> {
    await apiRequest(`/workflows/${workflowId}`, { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

export async function listAutomations(): Promise<MikeWorkflow[]> {
    return apiRequest<MikeWorkflow[]>("/automations");
}

export async function createAutomation(payload: {
    title: string;
    file: File;
}): Promise<MikeWorkflow> {
    const formData = new FormData();
    formData.append("title", payload.title);
    formData.append("file", payload.file);
    return apiRequest<MikeWorkflow>("/automations", {
        method: "POST",
        body: formData,
    });
}

export async function updateAutomation(
    automationId: string,
    payload: { title?: string; variables?: AutomationVariable[] },
): Promise<MikeWorkflow> {
    return apiRequest<MikeWorkflow>(`/automations/${automationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function reanalyzeAutomation(automationId: string): Promise<MikeWorkflow> {
    return apiRequest<MikeWorkflow>(`/automations/${automationId}/reanalyze`, {
        method: "POST",
    });
}

export async function deleteAutomation(automationId: string): Promise<void> {
    await apiRequest(`/automations/${automationId}`, { method: "DELETE" });
}

export async function generateAutomationContract(
    automationId: string,
    payload: { filename: string; values: Record<string, unknown> },
): Promise<AutomationGenerateResult> {
    return apiRequest<AutomationGenerateResult>(
        `/automations/${automationId}/generate`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        },
    );
}

// ---------------------------------------------------------------------------
// Workflow Runs (Flow execution history)
// ---------------------------------------------------------------------------

export async function listWorkflowRuns(workflowId: string): Promise<WorkflowRun[]> {
    return apiRequest<WorkflowRun[]>(`/workflows/${workflowId}/runs`);
}

export async function createWorkflowRun(payload: {
    workflowId: string;
    project_id: string | null;
    document_ids: string[];
}): Promise<WorkflowRun> {
    return apiRequest<WorkflowRun>(`/workflows/${payload.workflowId}/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            project_id: payload.project_id,
            document_ids: payload.document_ids,
        }),
    });
}

export async function getWorkflowRun(runId: string): Promise<WorkflowRun> {
    return apiRequest<WorkflowRun>(`/workflow-runs/${runId}`);
}

export async function updateWorkflowRunInputs(runId: string, inputs: Record<string, unknown>): Promise<WorkflowRun> {
    return apiRequest<WorkflowRun>(`/workflow-runs/${runId}/inputs`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inputs),
    });
}

export async function streamWorkflowRunExecute(payload: {
    runId: string;
    model?: string;
    engine?: "mike" | "pipelex";
    pipelex_dry_run?: boolean;
    generate_docx?: boolean;
    signal?: AbortSignal;
}): Promise<Response> {
    const { runId, signal, ...body } = payload;
    const authHeaders = await getAuthHeader();
    return fetch(`${API_BASE}/workflow-runs/${runId}/execute`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            ...authHeaders,
        },
        body: JSON.stringify(body),
        signal,
    });
}

export async function listHiddenWorkflows(): Promise<string[]> {
    return apiRequest<string[]>("/workflows/hidden");
}

export async function hideWorkflow(workflowId: string): Promise<void> {
    await apiRequest("/workflows/hidden", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow_id: workflowId }),
    });
}

export async function unhideWorkflow(workflowId: string): Promise<void> {
    await apiRequest(`/workflows/hidden/${workflowId}`, { method: "DELETE" });
}

export async function shareWorkflow(
    workflowId: string,
    payload: { emails: string[]; allow_edit: boolean },
): Promise<void> {
    await apiRequest<void>(`/workflows/${workflowId}/share`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
}

export async function listWorkflowShares(workflowId: string): Promise<
    {
        id: string;
        shared_with_email: string;
        allow_edit: boolean;
        created_at: string;
    }[]
> {
    return apiRequest(`/workflows/${workflowId}/shares`);
}

export async function deleteWorkflowShare(
    workflowId: string,
    shareId: string,
): Promise<void> {
    await apiRequest(`/workflows/${workflowId}/shares/${shareId}`, {
        method: "DELETE",
    });
}
