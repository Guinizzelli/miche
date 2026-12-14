"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { FlowConfig, FlowStep, HtmlTemplateDocument, MikeProject } from "@/app/components/shared/types";
import { FileDirectory } from "@/app/components/shared/FileDirectory";
import { useDirectoryData } from "@/app/components/shared/useDirectoryData";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { getModelProvider, isModelAvailable, providerLabel } from "@/app/lib/modelAvailability";
import {
    convertWorkflowHtmlToPdf,
    createWorkflowRun,
    downloadGeneratedFile,
    listProjectHtmlTemplates,
    uploadProjectDocument,
    updateWorkflowRunInputs,
    streamWorkflowRunExecute,
    updateCanvasWorkflow,
    getProjectDirectoryLevel,
} from "@/app/lib/mikeApi";
import type { Document } from "@/app/components/shared/types";

type StepId = 1 | 2 | 3;
const FLOW_DEFAULT_PROMPT_MODEL = "gpt-6.1-sol";

type PipelexStatusEvent = {
    type: "pipelex_status";
    phase?: string;
    status?: "start" | "progress" | "done";
    message?: string;
    elapsedMs?: number;
    outputFileCount?: number;
    methodPath?: string;
    outputDir?: string;
    steps?: Array<{ id: string; title: string; output_var?: string | null; index: number }>;
};

function firstStep<T extends FlowStep["type"]>(
    flow: FlowConfig,
    type: T,
): Extract<FlowStep, { type: T }> | null {
    return (flow.steps.find((s) => s.type === type) as Extract<
        FlowStep,
        { type: T }
    >) ?? null;
}

function previewPromptFromFlow(flow: FlowConfig, selectionValue: string): string {
    const steps = flow.steps ?? [];
    if (!steps.length) return "";
    const byId = new Map(steps.map((s) => [s.id, s]));
    const vars: Record<string, string> = {};
    const firstSelection = steps.find((s) => s.type === "selection");
    if (firstSelection?.type === "selection") {
        const key = (firstSelection.config?.var ?? "").trim();
        if (key) vars[key] = selectionValue;
    }

    const branchScopedIds = new Set<string>();
    const markBranchPath = (rootId?: string) => {
        if (!rootId) return;
        const stack = [rootId];
        while (stack.length) {
            const id = stack.pop();
            if (!id || branchScopedIds.has(id)) continue;
            const current = byId.get(id);
            if (!current) continue;
            branchScopedIds.add(id);
            const explicit = "next_step_id" in current ? current.next_step_id?.trim() : "";
            if (explicit) stack.push(explicit);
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
    for (const s of steps) {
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

    const nextLinear = (id: string) => {
        const idx = steps.findIndex((s) => s.id === id);
        return idx >= 0 ? steps.slice(idx + 1).find((s) => s.type !== "note")?.id ?? null : null;
    };
    const render = (text: string) =>
        text.replace(/{{\s*([A-Za-z0-9_-]{1,64})\s*}}/g, (_m, name) => vars[name] ?? "");

    let cursorId: string | null = steps[0]?.id ?? null;
    const visited = new Set<string>();
    for (let guard = 0; guard < steps.length * 3 && cursorId; guard++) {
        const step = byId.get(cursorId);
        if (!step || visited.has(step.id)) break;
        visited.add(step.id);

        if (step.type === "note") {
            cursorId = nextLinear(step.id);
            continue;
        }
        if (step.type === "prompt") return render(step.config?.prompt_md ?? "");
        if (step.type === "condition") {
            const varName = (step.config?.var ?? "").trim();
            const expected = (step.config?.equals ?? "").trim();
            const actual = vars[varName] ?? "";
            const routed = actual === expected ? step.config?.if_true_step_id : step.config?.if_false_step_id;
            cursorId = routed?.trim() || nextLinear(step.id);
            continue;
        }
        if (step.type === "switch") {
            const varName = (step.config?.var ?? "").trim();
            const actual = vars[varName] ?? "";
            const match = (step.config?.cases ?? []).find((c) => (c.value ?? "").trim() === actual.trim());
            cursorId = match?.step_id?.trim() || step.config?.default_step_id?.trim() || nextLinear(step.id);
            continue;
        }

        const explicit = "next_step_id" in step ? step.next_step_id?.trim() : "";
        if (explicit) {
            cursorId = explicit;
        } else if (branchScopedIds.has(step.id)) {
            cursorId = null;
        } else {
            cursorId = nextLinear(step.id);
        }
    }
    return (steps.find((s) => s.type === "prompt" && (s.config?.prompt_md ?? "").trim()) as Extract<
        FlowStep,
        { type: "prompt" }
    > | null)?.config?.prompt_md ?? "";
}

interface Props {
    open: boolean;
    onClose: () => void;
    workflowId: string;
    flow: FlowConfig;
    onRunSaved?: () => void;
}

function downloadTextFile(filename: string, content: string, type = "text/plain;charset=utf-8") {
    const blob = new Blob([content], { type });
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = blobUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

function downloadBase64File(filename: string, base64: string, type: string) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const blob = new Blob([bytes], { type });
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = blobUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

function safeDownloadName(value: string, fallback: string) {
    const cleaned = value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[\\/:*?"<>|]+/g, " ")
        .replace(/\s+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase();
    return cleaned || fallback;
}

export function FlowRunWizard({ open, onClose, workflowId, flow, onRunSaved }: Props) {
    const { profile } = useUserProfile();
    const [step, setStep] = useState<StepId>(1);
    const { loading, projects } = useDirectoryData(open);

    const selection = useMemo(() => firstStep(flow, "selection"), [flow]);
    const promptStep = useMemo(() => firstStep(flow, "prompt"), [flow]);
    const responseStep = useMemo(() => firstStep(flow, "response"), [flow]);

    const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
    const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(new Set());
    const [projectDocuments, setProjectDocuments] = useState<Document[]>([]);
    const [projectDocumentsLoading, setProjectDocumentsLoading] = useState(false);
    const [noDocMode, setNoDocMode] = useState(false);
    const [choice, setChoice] = useState<string>("");
    const [running, setRunning] = useState(false);
    const [error, setError] = useState("");
    const [output, setOutput] = useState("");
    const [generateDocx, setGenerateDocx] = useState(false);
    const [docxDownload, setDocxDownload] = useState<{ filename: string; download_url: string } | null>(null);
    const [htmlGenerated, setHtmlGenerated] = useState<{ filename: string; html: string; document_id?: string } | null>(null);
    const [showHtmlPreview, setShowHtmlPreview] = useState(false);
    const [docxDownloadError, setDocxDownloadError] = useState("");
    const [pdfConverting, setPdfConverting] = useState(false);
    const [showFullResult, setShowFullResult] = useState(false);
    const [fullResultSnapshot, setFullResultSnapshot] = useState("");
    const [pipelexStatuses, setPipelexStatuses] = useState<PipelexStatusEvent[]>([]);
    const [currentRunId, setCurrentRunId] = useState("");

    useEffect(() => {
        let active = true;
        if (!selectedProjectId) {
            setProjectDocuments([]);
            return;
        }
        setProjectDocumentsLoading(true);
        getProjectDirectoryLevel(selectedProjectId, { limit: 200 })
            .then((result) => { if (active) setProjectDocuments(result.documents); })
            .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Impossible de charger les documents du projet."); })
            .finally(() => { if (active) setProjectDocumentsLoading(false); });
        return () => { active = false; };
    }, [selectedProjectId]);
    const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
    const [templateProjectId, setTemplateProjectId] = useState("");
    const [htmlTemplates, setHtmlTemplates] = useState<HtmlTemplateDocument[]>([]);
    const [htmlTemplatesLoading, setHtmlTemplatesLoading] = useState(false);
    const [htmlTemplateError, setHtmlTemplateError] = useState("");
    const [selectedHtmlTemplateId, setSelectedHtmlTemplateId] = useState("");
    const [templateSaving, setTemplateSaving] = useState(false);

    const abortRef = useRef<AbortController | null>(null);

    useEffect(() => {
        if (!open) return;
        setStep(1);
        setSelectedProjectId(null);
        setSelectedDocIds(new Set());
        setNoDocMode(false);
        setChoice("");
        setRunning(false);
        setError("");
        setOutput("");
        setGenerateDocx(false);
        setDocxDownload(null);
        setHtmlGenerated(null);
        setShowHtmlPreview(false);
        setDocxDownloadError("");
        setPdfConverting(false);
        setShowFullResult(false);
        setFullResultSnapshot("");
        setPipelexStatuses([]);
        setCurrentRunId("");
        setTemplatePickerOpen(false);
        setTemplateProjectId(flow.html_template_project_id ?? "");
        setSelectedHtmlTemplateId(flow.html_template_document_id ?? "");
        setHtmlTemplates([]);
        setHtmlTemplateError("");
        setTemplateSaving(false);
        abortRef.current?.abort();
        abortRef.current = null;
    }, [flow.html_template_document_id, flow.html_template_project_id, open]);

    useEffect(() => {
        if (selectedHtmlTemplateId.trim()) {
            setGenerateDocx(false);
        }
    }, [selectedHtmlTemplateId]);

    useEffect(() => {
        if (!open || loading) return;
        if (!templateProjectId && projects.length > 0) {
            setTemplateProjectId(flow.html_template_project_id || selectedProjectId || projects[0].id);
        }
    }, [flow.html_template_project_id, loading, open, projects, selectedProjectId, templateProjectId]);

    useEffect(() => {
        if (!open || !templateProjectId) {
            setHtmlTemplates([]);
            return;
        }
        let cancelled = false;
        setHtmlTemplatesLoading(true);
        setHtmlTemplateError("");
        listProjectHtmlTemplates(templateProjectId)
            .then((templates) => {
                if (cancelled) return;
                setHtmlTemplates(templates);
                setSelectedHtmlTemplateId((current) => {
                    if (current && templates.some((template) => template.id === current)) return current;
                    if (flow.html_template_document_id && templates.some((template) => template.id === flow.html_template_document_id)) {
                        return flow.html_template_document_id;
                    }
                    return "";
                });
            })
            .catch((err) => {
                if (cancelled) return;
                setHtmlTemplates([]);
                setHtmlTemplateError(err instanceof Error ? err.message : String(err));
            })
            .finally(() => {
                if (!cancelled) setHtmlTemplatesLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [flow.html_template_document_id, open, templateProjectId]);

    if (!open) return null;

    const project = projects.find((p) => p.id === selectedProjectId) ?? null;
    const selectedDocuments = projectDocuments.filter((document) => selectedDocIds.has(document.id));

    const choices = selection?.config?.choices ?? [];
    const selectionPrompt = selection?.config?.prompt ?? "Select an option.";
    const selectionVar = (selection?.config?.var ?? "").trim();
    const responseVar = (responseStep?.config?.source_var ?? "final").trim() || "final";
    const requiresDocuments = flow.steps.some((s) => s.type === "documents");
    const hasHtmlTemplate = selectedHtmlTemplateId.trim().length > 0;
    const selectedHtmlTemplate = htmlTemplates.find((template) => template.id === selectedHtmlTemplateId) ?? null;
    const effectiveFlow: FlowConfig = {
        ...flow,
        html_template_document_id: selectedHtmlTemplateId.trim() || undefined,
        html_template_project_id: selectedHtmlTemplateId.trim() ? (templateProjectId || undefined) : undefined,
    };

    const canNext1 = !requiresDocuments || noDocMode || (!!selectedProjectId && selectedDocIds.size > 0);
    const canNext2 = !selectionVar || !!choice;
    const canRun = canNext1 && canNext2 && !running;

    function close() {
        abortRef.current?.abort();
        abortRef.current = null;
        onClose();
    }

    async function saveTemplateChoice() {
        setHtmlTemplateError("");
        setTemplateSaving(true);
        try {
            await updateCanvasWorkflow(workflowId, { flow_config: effectiveFlow });
        } catch (err) {
            setHtmlTemplateError(err instanceof Error ? err.message : String(err));
        } finally {
            setTemplateSaving(false);
        }
    }

    async function loadHtmlTemplateFile(file: File | null) {
        if (!file) return;
        setHtmlTemplateError("");
        if (!file.name.toLowerCase().endsWith(".html")) {
            setHtmlTemplateError("Choisis un fichier .html.");
            return;
        }
        const projectId = templateProjectId || selectedProjectId || projects[0]?.id || "";
        if (!projectId) {
            setHtmlTemplateError("Selectionne d'abord un projet pour stocker le template HTML.");
            return;
        }
        setTemplateSaving(true);
        try {
            const uploaded = await uploadProjectDocument(projectId, file);
            const templates = await listProjectHtmlTemplates(projectId);
            setTemplateProjectId(projectId);
            setHtmlTemplates(templates);
            const nextTemplate = templates.find((template) => template.id === uploaded.id)
                ?? templates.find((template) => template.filename === uploaded.filename)
                ?? templates[0]
                ?? null;
            if (!nextTemplate) {
                setHtmlTemplateError("Template importe, mais pas encore disponible comme template HTML. Verifie qu'il contient des zones/variables Mike.");
                return;
            }
            setSelectedHtmlTemplateId(nextTemplate.id);
            await updateCanvasWorkflow(workflowId, {
                flow_config: {
                    ...flow,
                    html_template_document_id: nextTemplate.id,
                    html_template_project_id: projectId,
                },
            });
            setTemplatePickerOpen(true);
        } catch (err) {
            setHtmlTemplateError(err instanceof Error ? err.message : String(err));
        } finally {
            setTemplateSaving(false);
        }
    }

    async function run() {
        if (!noDocMode && requiresDocuments && (!project || selectedDocIds.size === 0)) return;
        setError("");

        if (profile?.apiKeys) {
            const unavailable = flow.steps
                .filter((s): s is Extract<FlowStep, { type: "prompt" }> => s.type === "prompt")
                .map((s) => ({ step: s, model: s.config?.model?.trim() || FLOW_DEFAULT_PROMPT_MODEL }))
                .find(({ model }) => !isModelAvailable(model, profile.apiKeys));
            if (unavailable?.model) {
                const provider = getModelProvider(unavailable.model);
                setError(
                    `Le bloc "${unavailable.step.title ?? unavailable.step.id}" utilise ${unavailable.model}, mais la cle ${provider ? providerLabel(provider) : "provider"} n'est pas configuree.`,
                );
                return;
            }
        }

        setRunning(true);
        setOutput("");
        setDocxDownload(null);
        setHtmlGenerated(null);
        setShowHtmlPreview(false);
        setDocxDownloadError("");
        setPdfConverting(false);
        setFullResultSnapshot("");
        setPipelexStatuses([]);
        const controller = new AbortController();
        abortRef.current = controller;

        try {
            // 0) Persist latest flow config so execution uses current canvas state.
            await updateCanvasWorkflow(workflowId, { flow_config: effectiveFlow });

            // 1) Create run
            const runRow = await createWorkflowRun({
                workflowId,
                project_id: project?.id ?? null,
                document_ids: Array.from(selectedDocIds),
            });
            setCurrentRunId(runRow.id);

            // 2) Store selection answer (inputs)
            if (selectionVar) {
                await updateWorkflowRunInputs(runRow.id, {
                    [selectionVar]: choice,
                });
            }

            // 3) Execute run (streaming)
            const resp = await streamWorkflowRunExecute({
                runId: runRow.id,
                engine: "pipelex",
                generate_docx: hasHtmlTemplate ? false : generateDocx,
                signal: controller.signal,
            });
            if (!resp.ok) {
                const text = await resp.text();
                throw new Error(text || `HTTP ${resp.status}`);
            }

            const reader = resp.body?.getReader();
            if (!reader) throw new Error("No response body");
            const decoder = new TextDecoder();
            let buffer = "";

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split("\n");
                buffer = lines.pop() || "";

                for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed.startsWith("data:")) continue;
                    const payload = trimmed.slice(5).trim();
                    if (!payload || payload === "[DONE]") continue;
                    let data: unknown;
                    try {
                        data = JSON.parse(payload);
                    } catch {
                        continue;
                    }
                    const obj = data as { type?: string; text?: string; message?: string };
                    if (obj.type === "pipelex_status") {
                        setPipelexStatuses((prev) => [...prev.slice(-11), data as PipelexStatusEvent]);
                    }
                    if (obj.type === "final_output" && typeof obj.text === "string") {
                        setOutput(obj.text);
                    }
                    if (obj.type === "doc_created" && typeof (obj as { download_url?: unknown }).download_url === "string") {
                        setDocxDownload({
                            filename:
                                typeof (obj as { filename?: unknown }).filename === "string"
                                    ? (obj as { filename: string }).filename
                                    : "workflow-result.docx",
                            download_url: (obj as { download_url: string }).download_url,
                        });
                    }
                    if (obj.type === "html_created" && typeof (obj as { html?: unknown }).html === "string") {
                        setHtmlGenerated({
                            filename:
                                typeof (obj as { filename?: unknown }).filename === "string"
                                    ? (obj as { filename: string }).filename
                                    : "workflow-result.html",
                            html: (obj as { html: string }).html,
                            document_id:
                                typeof (obj as { document_id?: unknown }).document_id === "string"
                                    ? (obj as { document_id: string }).document_id
                                    : undefined,
                        });
                    }
                    if (obj.type === "error" && typeof obj.message === "string") {
                        setError(obj.message);
                    }
                }
            }

            onRunSaved?.();
        } catch (e) {
            setError((e as Error).message || "Run failed");
        } finally {
            setRunning(false);
            abortRef.current = null;
        }
    }

    async function downloadDocx() {
        if (!docxDownload) return;
        setDocxDownloadError("");
        try {
            const blob = await downloadGeneratedFile(docxDownload.download_url);
            const blobUrl = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = blobUrl;
            anchor.download = docxDownload.filename;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        } catch (error) {
            setDocxDownloadError(error instanceof Error ? error.message : "Telechargement impossible.");
        }
    }

    function downloadHtml() {
        if (!htmlGenerated) return;
        downloadTextFile(htmlGenerated.filename || "workflow-result.html", htmlGenerated.html, "text/html;charset=utf-8");
    }

    async function convertHtmlToPdf() {
        if (!htmlGenerated || pdfConverting) return;
        setDocxDownloadError("");
        setPdfConverting(true);
        try {
            const result = await convertWorkflowHtmlToPdf({
                html: htmlGenerated.html,
                filename: htmlGenerated.filename || "workflow-result.html",
            });
            downloadBase64File(result.filename, result.base64, result.mime_type || "application/pdf");
        } catch (error) {
            setDocxDownloadError(error instanceof Error ? error.message : "Conversion PDF impossible.");
        } finally {
            setPdfConverting(false);
        }
    }

    function downloadRunLogs() {
        const payload = {
            run_id: currentRunId || null,
            workflow_id: workflowId,
            project_id: selectedProjectId,
            document_ids: Array.from(selectedDocIds),
            selected_choice: choice || null,
            status: running ? "running" : error ? "error" : output ? "completed" : "idle",
            error: error || null,
            pipelex_statuses: pipelexStatuses,
            output,
            html: htmlGenerated
                ? {
                    filename: htmlGenerated.filename,
                    document_id: htmlGenerated.document_id ?? null,
                    bytes: htmlGenerated.html.length,
                }
                : null,
            docx: docxDownload,
            downloaded_at: new Date().toISOString(),
        };
        const filename = `canvas-run-${safeDownloadName(currentRunId || workflowId, "run")}-logs.json`;
        downloadTextFile(filename, JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    }

    function formatElapsed(ms?: number) {
        if (typeof ms !== "number" || !Number.isFinite(ms)) return "";
        const seconds = Math.max(0, Math.round(ms / 1000));
        const minutes = Math.floor(seconds / 60);
        const rest = seconds % 60;
        return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
    }

    const latestPipelexStatus = pipelexStatuses[pipelexStatuses.length - 1];
    const pipelexPlan = pipelexStatuses.find((event) => event.phase === "plan")?.steps ?? [];

    return (
        <div className="fixed inset-0 z-101 flex items-center justify-center bg-black/20 backdrop-blur-xs">
            <div className="flex w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#1f1f1e]" style={{ height: 680 }}>
                <div className="flex shrink-0 items-center justify-between border-b border-gray-100 px-6 pb-3 pt-5 dark:border-white/10">
                    <div>
                        <p className="text-xs text-gray-400 dark:text-neutral-500">Flow run</p>
                        <p className="text-lg font-medium text-gray-800 dark:text-neutral-100">
                            Exécuter le workflow
                        </p>
                    </div>
                    <button
                        onClick={close}
                        className="rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:text-neutral-500 dark:hover:bg-white/10 dark:hover:text-neutral-200"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                <div className="flex-1 min-h-0 grid grid-cols-12 gap-0">
                    <div className="col-span-5 overflow-y-auto border-r border-gray-100 p-5 dark:border-white/10">
                        <div className="flex items-center justify-between">
                            <p className="text-sm font-medium text-gray-700 dark:text-neutral-200">Step {step} of 3</p>
                            <div className="flex gap-2">
                                {step > 1 && (
                                    <button
                                        type="button"
                                        onClick={() => setStep((s) => (s - 1) as StepId)}
                                        className="rounded-md border border-gray-200 px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                    >
                                        Retour
                                    </button>
                                )}
                                {step < 3 && (
                                    <button
                                        type="button"
                                        disabled={(step === 1 && !canNext1) || (step === 2 && !canNext2)}
                                        onClick={() => setStep((s) => (s + 1) as StepId)}
                                        className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                    >
                                        Suivant
                                    </button>
                                )}
                            </div>
                        </div>

                        {step === 1 && (
                            <div className="mt-4 space-y-3">
                                <p className="text-xs text-gray-500 dark:text-neutral-400">
                                    Choose a project and select document(s) from it.
                                </p>
                                {!requiresDocuments && (
                                    <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                                        This flow can run without documents.
                                    </div>
                                )}
                                {!requiresDocuments && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setNoDocMode((prev) => {
                                                const next = !prev;
                                                if (next) setSelectedDocIds(new Set());
                                                return next;
                                            });
                                        }}
                                        className={`rounded-md border px-2.5 py-1 text-xs hover:bg-gray-50 ${
                                            noDocMode
                                                ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                                : "border-gray-200 text-gray-700"
                                        }`}
                                    >
                                        {noDocMode ? "No doc: ON" : "No doc"}
                                    </button>
                                )}
                                <select
                                    value={selectedProjectId ?? ""}
                                    onChange={(e) => {
                                        const v = e.target.value || null;
                                        setSelectedProjectId(v);
                                        setSelectedDocIds(new Set());
                                    }}
                                    className="w-full rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                >
                                    <option value="">Select a project…</option>
                                    {projects.map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.name}
                                        </option>
                                    ))}
                                </select>

                                <FileDirectory
                                    documents={projectDocuments}
                                    loading={loading || projectDocumentsLoading}
                                    selectedDocuments={selectedDocuments}
                                    onChange={(next) => setSelectedDocIds(new Set(next.map((document) => document.id)))}
                                    showTabs={false}
                                />
                            </div>
                        )}

                        {step === 2 && (
                            <div className="mt-4 space-y-3">
                                <p className="text-xs text-gray-500">{selectionPrompt}</p>
                                {choices.length === 0 ? (
                                    <p className="text-sm text-gray-400">
                                        No choices configured in this workflow.
                                    </p>
                                ) : (
                                    <div className="space-y-2">
                                        {choices.map((c) => (
                                            <label key={c} className="flex items-center gap-2 text-sm text-gray-700">
                                                <input
                                                    type="radio"
                                                    name="flow-choice"
                                                    value={c}
                                                    checked={choice === c}
                                                    onChange={() => setChoice(c)}
                                                />
                                                {c}
                                            </label>
                                        ))}
                                    </div>
                                )}
                                {selectionVar && (
                                    <p className="text-xs text-gray-400">
                                        Saved as variable <code>{selectionVar}</code>.
                                    </p>
                                )}
                            </div>
                        )}

                        {step === 3 && (
                            <div className="mt-4 space-y-3">
                                <p className="text-xs text-gray-500">
                                    Lance l'analyse avec les modèles configurés dans les blocs prompt.
                                </p>
                                <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-500 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-400">
                                    Les prompts sans modèle dédié utilisent GPT-5.5 par défaut.
                                </div>
                                {hasHtmlTemplate && (
                                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-100">
                                        Template HTML actif : {selectedHtmlTemplate?.filename ?? "template selectionne"}. Le run demandera un JSON final a Pipelex puis Mike rendra le HTML automatiquement.
                                    </div>
                                )}
                                {!hasHtmlTemplate && (
                                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100">
                                        Aucun template HTML n'est attache a ce Canvas. Le .mthds peut parler de DOCX/HTML, mais Mike ne fera le rendu HTML automatique que si un template HTML est selectionne dans la configuration Canvas.
                                    </div>
                                )}
                                {!hasHtmlTemplate && (
                                    <label className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs text-gray-700 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200">
                                        <input
                                            type="checkbox"
                                            checked={generateDocx}
                                            onChange={(event) => setGenerateDocx(event.target.checked)}
                                        />
                                        Generer un DOCX final
                                    </label>
                                )}
                                <div className="rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                    <div className="flex items-center justify-between gap-3">
                                        <div>
                                            <p className="text-xs font-medium text-gray-700 dark:text-neutral-200">Template HTML du Canvas</p>
                                            <p className="mt-0.5 text-[11px] text-gray-400 dark:text-neutral-500">
                                                {selectedHtmlTemplate?.filename ?? "Aucun template HTML selectionne"}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setTemplatePickerOpen((current) => !current)}
                                            className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                        >
                                            Changer template
                                        </button>
                                    </div>
                                    {templatePickerOpen && (
                                        <div className="mt-3 space-y-2">
                                            <div className="grid gap-2 sm:grid-cols-2">
                                                <select
                                                    value={templateProjectId}
                                                    disabled={htmlTemplatesLoading || templateSaving}
                                                    onChange={(event) => {
                                                        setTemplateProjectId(event.target.value);
                                                        setSelectedHtmlTemplateId("");
                                                    }}
                                                    className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#111110] dark:text-neutral-100 dark:focus:border-white/25"
                                                >
                                                    {projects.map((project) => (
                                                        <option key={project.id} value={project.id}>
                                                            {project.name}
                                                        </option>
                                                    ))}
                                                </select>
                                                <select
                                                    value={selectedHtmlTemplateId}
                                                    disabled={htmlTemplatesLoading || templateSaving || htmlTemplates.length === 0}
                                                    onChange={(event) => setSelectedHtmlTemplateId(event.target.value)}
                                                    className="w-full rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-800 outline-hidden focus:border-gray-400 disabled:opacity-50 dark:border-white/10 dark:bg-[#111110] dark:text-neutral-100 dark:focus:border-white/25"
                                                >
                                                    <option value="">Aucun template HTML</option>
                                                    {htmlTemplates.map((template) => (
                                                        <option key={template.id} value={template.id}>
                                                            {template.filename}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            {selectedHtmlTemplate && (
                                                <p className="text-[11px] text-gray-500 dark:text-neutral-500">
                                                    Variables: {[...selectedHtmlTemplate.variables.escaped, ...selectedHtmlTemplate.variables.raw.map((item) => `${item} (HTML)`)].join(", ") || "aucune"}
                                                </p>
                                            )}
                                            <label className="block rounded-md border border-dashed border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-600 hover:bg-gray-100 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-300 dark:hover:bg-white/[0.07]">
                                                <span className="font-medium">Charger un autre template HTML</span>
                                                <span className="mt-0.5 block text-[11px] text-gray-400 dark:text-neutral-500">
                                                    Le fichier sera ajoute au projet selectionne puis choisi pour ce Canvas.
                                                </span>
                                                <input
                                                    type="file"
                                                    accept=".html,text/html"
                                                    disabled={htmlTemplatesLoading || templateSaving}
                                                    onChange={(event) => {
                                                        void loadHtmlTemplateFile(event.target.files?.[0] ?? null);
                                                        event.currentTarget.value = "";
                                                    }}
                                                    className="sr-only"
                                                />
                                            </label>
                                            {htmlTemplateError && (
                                                <pre className="whitespace-pre-wrap rounded-md border border-red-100 bg-red-50 p-2 text-[11px] text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-200">
                                                    {htmlTemplateError}
                                                </pre>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => void saveTemplateChoice()}
                                                disabled={templateSaving || htmlTemplatesLoading}
                                                className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                            >
                                                {templateSaving ? "Enregistrement..." : "Enregistrer sur ce Canvas"}
                                            </button>
                                        </div>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => void run()}
                                    disabled={!canRun}
                                    className="w-full rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                                >
                                    {running ? "Running…" : "Run"}
                                </button>
                                {error && <p className="text-sm text-red-600">{error}</p>}
                                {!error && running && latestPipelexStatus && (
                                    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 dark:border-white/10 dark:bg-[#181817]">
                                        <p className="text-xs font-medium text-gray-700 dark:text-neutral-200">
                                            {latestPipelexStatus.message || "Execution Pipelex en cours..."}
                                        </p>
                                        {latestPipelexStatus.elapsedMs != null && (
                                            <p className="mt-1 text-[11px] text-gray-400 dark:text-neutral-500">
                                                Temps ecoule: {formatElapsed(latestPipelexStatus.elapsedMs)}
                                                {latestPipelexStatus.outputFileCount != null
                                                    ? ` · fichiers Pipelex: ${latestPipelexStatus.outputFileCount}`
                                                    : ""}
                                            </p>
                                        )}
                                    </div>
                                )}
                                {!error && running && !latestPipelexStatus && (
                                    <p className="text-xs text-gray-400 dark:text-neutral-500">
                                        The workflow is reading your documents and generating the result…
                                    </p>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="col-span-7 overflow-y-auto p-5">
                        <div className="flex items-center justify-between">
                            <p className="text-sm font-medium text-gray-700">Résultat</p>
                            <button
                                type="button"
                                onClick={() => {
                                    setFullResultSnapshot(output);
                                    setShowFullResult(true);
                                }}
                                disabled={!output || running}
                                className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                Result complet
                            </button>
                            <button
                                type="button"
                                onClick={downloadRunLogs}
                                disabled={!currentRunId && pipelexStatuses.length === 0 && !output && !error}
                                className="ml-2 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                Telecharger logs
                            </button>
                        </div>
                        <div className="mt-3 rounded-xl border border-gray-200 bg-gray-50 p-4 dark:border-white/10 dark:bg-white/[0.04]">
                            {pipelexStatuses.length > 0 && (
                                <div className="mb-3 rounded-lg border border-gray-200 bg-white p-3 dark:border-white/10 dark:bg-[#181817]">
                                    <div className="flex items-center justify-between gap-3">
                                        <p className="text-xs font-semibold text-gray-700">Etat Pipelex</p>
                                        {latestPipelexStatus?.elapsedMs != null && (
                                            <p className="text-[11px] text-gray-400">{formatElapsed(latestPipelexStatus.elapsedMs)}</p>
                                        )}
                                    </div>
                                    {pipelexPlan.length > 0 && (
                                        <div className="mt-2 flex flex-wrap gap-1.5">
                                            {pipelexPlan.map((item) => (
                                                <span
                                                    key={item.id}
                                                    className="rounded-md border border-gray-100 bg-gray-50 px-2 py-1 text-[11px] text-gray-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-neutral-300"
                                                    title={item.output_var ? `Sortie: ${item.output_var}` : undefined}
                                                >
                                                    {item.index}. {item.title}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    <div className="mt-2 space-y-1">
                                        {pipelexStatuses.slice(-5).map((event, index) => (
                                            <div key={`${event.phase}-${event.status}-${index}`} className="flex items-start gap-2 text-[11px]">
                                                <span
                                                    className={`mt-1 h-1.5 w-1.5 rounded-full ${
                                                        event.status === "done"
                                                            ? "bg-emerald-500"
                                                            : event.status === "progress"
                                                              ? "bg-amber-500"
                                                              : "bg-gray-400"
                                                    }`}
                                                />
                                                <span className="min-w-0 flex-1 text-gray-500 dark:text-neutral-400">
                                                    {event.message || event.phase}
                                                    {event.outputFileCount != null ? ` · ${event.outputFileCount} fichier(s)` : ""}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {docxDownload && (
                                <button
                                    type="button"
                                    onClick={() => void downloadDocx()}
                                    className="mb-3 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                >
                                    Telecharger {docxDownload.filename}
                                </button>
                            )}
                            {htmlGenerated && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => setShowHtmlPreview(true)}
                                        className="mb-3 ml-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                    >
                                        Ouvrir HTML {htmlGenerated.filename}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={downloadHtml}
                                        className="mb-3 ml-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                    >
                                        Telecharger HTML
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void convertHtmlToPdf()}
                                        disabled={pdfConverting}
                                        className="mb-3 ml-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-200 dark:hover:bg-white/[0.06]"
                                    >
                                        {pdfConverting ? "Conversion..." : "Convertir PDF"}
                                    </button>
                                </>
                            )}
                            {docxDownloadError && (
                                <p className="mb-3 text-xs text-red-600">{docxDownloadError}</p>
                            )}
                            {output ? (
                                <pre className="max-h-[300px] overflow-auto whitespace-pre-wrap font-sans text-sm text-gray-800 dark:text-neutral-200">
                                    {output}
                                </pre>
                            ) : running ? (
                                <p className="text-sm text-gray-400">
                                    Analyse en cours. Le resultat final apparaitra ici a la fin du run.
                                </p>
                            ) : (
                                <p className="text-sm text-gray-400">
                                    Run the workflow to see output here.
                                </p>
                            )}
                        </div>
                        {(previewPromptFromFlow(flow, choice || "") || promptStep?.config?.prompt_md) && (
                            <div className="mt-4">
                                <p className="text-xs font-medium text-gray-500 mb-1">
                                    Prompt défini dans le workflow
                                </p>
                                <pre className="whitespace-pre-wrap rounded-md border border-gray-200 bg-white p-3 font-mono text-xs text-gray-600 dark:border-white/10 dark:bg-[#181817] dark:text-neutral-300">
                                    {previewPromptFromFlow(flow, choice || "") || promptStep?.config?.prompt_md}
                                </pre>
                            </div>
                        )}
                        {responseVar && (
                            <p className="mt-2 text-xs text-gray-400 dark:text-neutral-500">
                                Le résultat affiche la variable{" "}
                                <code>{responseVar}</code>.
                            </p>
                        )}
                    </div>
                </div>
            </div>

            {showFullResult && (
                <div className="fixed inset-0 z-110 flex items-center justify-center bg-black/35 p-4">
                    <div className="w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#1f1f1e]">
                        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3 dark:border-white/10">
                            <p className="text-sm font-medium text-gray-800 dark:text-neutral-100">Result complet</p>
                            <button
                                type="button"
                                onClick={() => setShowFullResult(false)}
                                className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                            >
                                Fermer
                            </button>
                        </div>
                        <div className="max-h-[72vh] overflow-auto p-5">
                            <pre className="whitespace-pre-wrap font-sans text-sm text-gray-800 dark:text-neutral-200">
                                {fullResultSnapshot || "No output."}
                            </pre>
                        </div>
                    </div>
                </div>
            )}
            {showHtmlPreview && htmlGenerated && (
                <div className="fixed inset-0 z-110 flex items-center justify-center bg-black/35 p-4">
                    <div className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-[#1f1f1e]">
                        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3 dark:border-white/10">
                            <div>
                                <p className="text-sm font-medium text-gray-800 dark:text-neutral-100">Preview HTML</p>
                                <p className="text-xs text-gray-400 dark:text-neutral-500">{htmlGenerated.filename}</p>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={downloadHtml}
                                    className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                >
                                    Telecharger HTML
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void convertHtmlToPdf()}
                                    disabled={pdfConverting}
                                    className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                >
                                    {pdfConverting ? "Conversion..." : "Convertir PDF"}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowHtmlPreview(false)}
                                    className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.06]"
                                >
                                    Fermer
                                </button>
                            </div>
                        </div>
                        <iframe
                            title="Preview HTML workflow"
                            sandbox=""
                            srcDoc={htmlGenerated.html}
                            className="min-h-0 flex-1 bg-white"
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
