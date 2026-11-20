"use client";

import { useEffect, useMemo, useState } from "react";
import {
    Download,
    FileCode,
    FileText,
    Loader2,
    Pencil,
    RefreshCw,
    Save,
    Trash2,
} from "lucide-react";
import type {
    Document as MikeDocument,
    ProjectNote,
    ProjectNoteTemplate,
} from "@/app/components/shared/types";
import {
    createProjectNote,
    deleteProjectNote,
    fetchProjectNotePdfBlob,
    listProjectNotes,
    updateProjectNote,
} from "@/app/lib/mikeApi";
import { ModelToggle } from "@/app/components/assistant/ModelToggle";
import { useSelectedModel } from "@/app/hooks/useSelectedModel";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import {
    getModelProvider,
    isModelAvailable,
    type ModelProvider,
} from "@/app/lib/modelAvailability";
import { ApiKeyMissingPopup } from "@/app/components/popups/ApiKeyMissingPopup";

const TEMPLATES: { id: ProjectNoteTemplate; label: string }[] = [
    { id: "legal_memo", label: "Mémo juridique" },
    { id: "synthesis", label: "Fiche de synthèse" },
    { id: "timeline", label: "Chronologie / procédure" },
];

function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
    });
}

function templateLabel(template: ProjectNoteTemplate) {
    return TEMPLATES.find((t) => t.id === template)?.label ?? template;
}

interface Props {
    projectId: string;
    projectName: string;
    documents: MikeDocument[];
    search: string;
    canEdit: boolean;
}

export function ProjectNotesView({
    projectId,
    projectName,
    documents,
    search,
    canEdit,
}: Props) {
    const [notes, setNotes] = useState<ProjectNote[]>([]);
    const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [generating, setGenerating] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [compileError, setCompileError] = useState<string | null>(null);
    const [title, setTitle] = useState("Nouvelle note");
    const [template, setTemplate] =
        useState<ProjectNoteTemplate>("legal_memo");
    const [selectedTemplateDocId, setSelectedTemplateDocId] =
        useState<string | null>(null);
    const [prompt, setPrompt] = useState("");
    const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
    const [draftSource, setDraftSource] = useState("");
    const [pdfObjectUrl, setPdfObjectUrl] = useState<string | null>(null);
    const [pdfLoading, setPdfLoading] = useState(false);
    const [pdfError, setPdfError] = useState<string | null>(null);
    const { profile } = useUserProfile();
    const apiKeys = profile?.apiKeys;
    const [model, setModel] = useSelectedModel({
        lastSelectedModel: profile?.lastSelectedChatModel,
        apiKeys,
    });
    const [apiKeyModalProvider, setApiKeyModalProvider] =
        useState<ModelProvider | null>(null);

    const readyDocs = useMemo(
        () => documents.filter((d) => d.status === "ready"),
        [documents],
    );
    const typstTemplateDocs = useMemo(
        () =>
            readyDocs.filter(
                (d) =>
                    d.file_type === "typ" ||
                    d.filename.toLowerCase().endsWith(".typ"),
            ),
        [readyDocs],
    );
    const sourceDocs = useMemo(
        () => readyDocs.filter((d) => d.id !== selectedTemplateDocId),
        [readyDocs, selectedTemplateDocId],
    );
    const activeNote = notes.find((n) => n.id === activeNoteId) ?? null;
    const filteredNotes = search
        ? notes.filter((n) =>
              n.title.toLowerCase().includes(search.toLowerCase()),
          )
        : notes;

    useEffect(() => {
        let alive = true;
        setLoading(true);
        listProjectNotes(projectId)
            .then((rows) => {
                if (!alive) return;
                setNotes(rows);
                setActiveNoteId((prev) => prev ?? rows[0]?.id ?? null);
            })
            .catch((e) => alive && setError(e.message || "Failed to load notes"))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
    }, [projectId]);

    useEffect(() => {
        if (!activeNote) {
            setDraftSource("");
            return;
        }
        setDraftSource(activeNote.typst_source);
        setCompileError(null);
    }, [activeNote?.id, activeNote?.typst_source]);

    useEffect(() => {
        let alive = true;
        let objectUrl: string | null = null;
        setPdfObjectUrl(null);
        setPdfError(null);
        if (!activeNote?.pdf_storage_path) {
            setPdfLoading(false);
            return;
        }
        setPdfLoading(true);
        fetchProjectNotePdfBlob({ projectId, noteId: activeNote.id })
            .then((blob) => {
                if (!alive) return;
                objectUrl = URL.createObjectURL(blob);
                setPdfObjectUrl(objectUrl);
            })
            .catch((e) => {
                if (!alive) return;
                setPdfError(e instanceof Error ? e.message : "Impossible de charger le PDF");
            })
            .finally(() => {
                if (alive) setPdfLoading(false);
            });
        return () => {
            alive = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [projectId, activeNote?.id, activeNote?.updated_at, activeNote?.pdf_storage_path]);

    const toggleDoc = (docId: string) => {
        setSelectedDocIds((prev) =>
            prev.includes(docId)
                ? prev.filter((id) => id !== docId)
                : [...prev, docId],
        );
    };

    const handleTemplateDocChange = (docId: string) => {
        const next = docId || null;
        setSelectedTemplateDocId(next);
        if (next) {
            setSelectedDocIds((prev) => prev.filter((id) => id !== next));
        }
    };

    const handleGenerate = async () => {
        if (apiKeys && !isModelAvailable(model, apiKeys)) {
            setApiKeyModalProvider(getModelProvider(model));
            return;
        }
        setGenerating(true);
        setError(null);
        setCompileError(null);
        try {
            const result = await createProjectNote({
                projectId,
                title,
                template,
                prompt,
                source_document_ids: selectedDocIds,
                typst_template_document_id: selectedTemplateDocId,
                model,
            });
            setNotes((prev) => [result.note, ...prev]);
            setActiveNoteId(result.note.id);
            setDraftSource(result.note.typst_source);
            setCompileError(result.compile_error);
        } catch (e) {
            setError(e instanceof Error ? e.message : "Failed to generate note");
        } finally {
            setGenerating(false);
        }
    };

    const handleSave = async () => {
        if (!activeNote) return;
        setSaving(true);
        setError(null);
        setCompileError(null);
        try {
            const result = await updateProjectNote({
                projectId,
                noteId: activeNote.id,
                typst_source: draftSource,
            });
            setNotes((prev) =>
                prev.map((n) => (n.id === result.note.id ? result.note : n)),
            );
            setCompileError(result.compile_error);
        } catch (e) {
            setError(e instanceof Error ? e.message : "Failed to recompile note");
        } finally {
            setSaving(false);
        }
    };

    const handleRename = async (note: ProjectNote) => {
        const next = window.prompt("Nouveau titre", note.title)?.trim();
        if (!next || next === note.title) return;
        try {
            const result = await updateProjectNote({
                projectId,
                noteId: note.id,
                title: next,
            });
            setNotes((prev) =>
                prev.map((n) => (n.id === result.note.id ? result.note : n)),
            );
        } catch (e) {
            setError(e instanceof Error ? e.message : "Failed to rename note");
        }
    };

    const handleDelete = async (note: ProjectNote) => {
        if (!window.confirm(`Supprimer "${note.title}" ?`)) return;
        try {
            await deleteProjectNote(projectId, note.id);
            setNotes((prev) => prev.filter((n) => n.id !== note.id));
            setActiveNoteId((prev) =>
                prev === note.id
                    ? notes.find((n) => n.id !== note.id)?.id ?? null
                    : prev,
            );
        } catch (e) {
            setError(e instanceof Error ? e.message : "Failed to delete note");
        }
    };

    return (
        <div className="flex min-h-0 flex-1 bg-white">
            <aside className="flex w-[340px] shrink-0 flex-col border-r border-gray-200">
                <div className="border-b border-gray-200 p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                        <div>
                            <p className="text-sm font-medium text-gray-900">
                                Notes
                            </p>
                            <p className="text-xs text-gray-400 truncate">
                                {projectName}
                            </p>
                        </div>
                        <ModelToggle
                            value={model}
                            onChange={setModel}
                            apiKeys={apiKeys}
                        />
                    </div>
                    <div className="space-y-2">
                        <input
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            disabled={!canEdit}
                            className="h-8 w-full rounded-md border border-gray-200 px-2 text-sm outline-none focus:border-gray-400"
                            placeholder="Titre"
                        />
                        <select
                            value={template}
                            disabled={!canEdit}
                            onChange={(e) =>
                                setTemplate(e.target.value as ProjectNoteTemplate)
                            }
                            className="h-8 w-full rounded-md border border-gray-200 bg-white px-2 text-sm outline-none focus:border-gray-400"
                        >
                            {TEMPLATES.map((t) => (
                                <option key={t.id} value={t.id}>
                                    {t.label}
                                </option>
                            ))}
                        </select>
                        <div className="flex items-center gap-2">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-gray-200 text-gray-500">
                                <FileCode className="h-4 w-4" />
                            </div>
                            <select
                                value={selectedTemplateDocId ?? ""}
                                disabled={!canEdit}
                                onChange={(e) =>
                                    handleTemplateDocChange(e.target.value)
                                }
                                className="h-8 min-w-0 flex-1 rounded-md border border-gray-200 bg-white px-2 text-sm outline-none focus:border-gray-400"
                                title="Template Typst"
                            >
                                <option value="">Aucun template Typst</option>
                                {typstTemplateDocs.map((doc) => (
                                    <option key={doc.id} value={doc.id}>
                                        {doc.filename}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <textarea
                            value={prompt}
                            onChange={(e) => setPrompt(e.target.value)}
                            disabled={!canEdit}
                            rows={4}
                            className="w-full resize-none rounded-md border border-gray-200 px-2 py-2 text-sm outline-none focus:border-gray-400"
                            placeholder="Consigne libre..."
                        />
                    </div>
                    <div className="mt-3 max-h-36 overflow-auto rounded-md border border-gray-100">
                        {sourceDocs.length === 0 ? (
                            <div className="px-3 py-3 text-xs text-gray-400">
                                Aucun document prêt dans ce projet.
                            </div>
                        ) : (
                            sourceDocs.map((doc) => (
                                <label
                                    key={doc.id}
                                    className="flex cursor-pointer items-center gap-2 border-b border-gray-50 px-3 py-2 text-xs text-gray-600 last:border-b-0 hover:bg-gray-50"
                                >
                                    <input
                                        type="checkbox"
                                        checked={selectedDocIds.includes(doc.id)}
                                        disabled={!canEdit}
                                        onChange={() => toggleDoc(doc.id)}
                                        className="h-3 w-3 accent-black"
                                    />
                                    <FileText className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                                    <span className="truncate">{doc.filename}</span>
                                </label>
                            ))
                        )}
                    </div>
                    <button
                        onClick={handleGenerate}
                        disabled={!canEdit || generating || !title.trim()}
                        className="mt-3 flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-gray-900 px-3 text-sm font-medium text-white transition-colors hover:bg-gray-700 disabled:bg-gray-300"
                    >
                        {generating ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                            <FileText className="h-4 w-4" />
                        )}
                        Générer
                    </button>
                </div>

                <div className="min-h-0 flex-1 overflow-auto">
                    {loading ? (
                        <div className="flex items-center gap-2 p-4 text-xs text-gray-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Chargement...
                        </div>
                    ) : filteredNotes.length === 0 ? (
                        <div className="p-4 text-xs text-gray-400">
                            Aucune note pour l’instant.
                        </div>
                    ) : (
                        filteredNotes.map((note) => (
                            <button
                                key={note.id}
                                onClick={() => setActiveNoteId(note.id)}
                                className={`group flex w-full items-start gap-3 border-b border-gray-50 px-4 py-3 text-left transition-colors ${
                                    activeNoteId === note.id
                                        ? "bg-gray-50"
                                        : "hover:bg-gray-50"
                                }`}
                            >
                                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium text-gray-800">
                                        {note.title}
                                    </span>
                                    <span className="mt-0.5 block truncate text-xs text-gray-400">
                                        {templateLabel(note.template)} ·{" "}
                                        {formatDate(note.updated_at)}
                                    </span>
                                </span>
                            </button>
                        ))
                    )}
                </div>
            </aside>

            <main className="grid min-w-0 flex-1 grid-cols-2">
                {!activeNote ? (
                    <div className="col-span-2 flex items-center justify-center text-sm text-gray-400">
                        Sélectionne ou génère une note.
                    </div>
                ) : (
                    <>
                        <section className="flex min-w-0 flex-col border-r border-gray-200">
                            <div className="flex h-10 items-center justify-between border-b border-gray-200 px-3">
                                <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-gray-900">
                                        {activeNote.title}
                                    </p>
                                </div>
                                <div className="flex items-center gap-1">
                                    <button
                                        onClick={() => handleRename(activeNote)}
                                        disabled={!canEdit}
                                        className="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                                        title="Renommer"
                                    >
                                        <Pencil className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                        onClick={handleSave}
                                        disabled={
                                            !canEdit || saving ||
                                            draftSource === activeNote.typst_source
                                        }
                                        className="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:text-gray-300"
                                        title="Recompiler"
                                    >
                                        {saving ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                            <RefreshCw className="h-3.5 w-3.5" />
                                        )}
                                    </button>
                                    <button
                                        onClick={handleSave}
                                        disabled={!canEdit || saving}
                                        className="flex h-7 w-7 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:text-gray-300"
                                        title="Enregistrer"
                                    >
                                        <Save className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                        onClick={() => handleDelete(activeNote)}
                                        disabled={!canEdit}
                                        className="flex h-7 w-7 items-center justify-center rounded-md text-red-500 hover:bg-red-50"
                                        title="Supprimer"
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            </div>
                            {(error || compileError) && (
                                <div className="border-b border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">
                                    {error || compileError}
                                </div>
                            )}
                            <textarea
                                value={draftSource}
                                onChange={(e) => setDraftSource(e.target.value)}
                                readOnly={!canEdit}
                                spellCheck={false}
                                className="min-h-0 flex-1 resize-none bg-white p-4 font-mono text-xs leading-5 text-gray-800 outline-none"
                            />
                        </section>

                        <section className="flex min-w-0 flex-col bg-gray-100">
                            <div className="flex h-10 items-center justify-between border-b border-gray-200 bg-white px-3">
                                <p className="text-sm font-medium text-gray-900">
                                    PDF
                                </p>
                                <div className="flex items-center gap-1">
                                    {activeNote.typ_url && (
                                        <a
                                            href={activeNote.typ_url}
                                            className="flex h-7 items-center gap-1 rounded-md px-2 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                                        >
                                            <Download className="h-3.5 w-3.5" />
                                            .typ
                                        </a>
                                    )}
                                    {(activeNote.pdf_download_url ||
                                        activeNote.pdf_url) && (
                                        <a
                                            href={
                                                activeNote.pdf_download_url ??
                                                activeNote.pdf_url ??
                                                undefined
                                            }
                                            className="flex h-7 items-center gap-1 rounded-md px-2 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                                        >
                                            <Download className="h-3.5 w-3.5" />
                                            PDF
                                        </a>
                                    )}
                                </div>
                            </div>
                            {pdfLoading ? (
                                <div className="flex flex-1 items-center justify-center gap-2 p-8 text-center text-sm text-gray-400">
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    Chargement du PDF…
                                </div>
                            ) : pdfObjectUrl ? (
                                <iframe
                                    key={pdfObjectUrl}
                                    src={pdfObjectUrl}
                                    className="min-h-0 flex-1"
                                    title={activeNote.title}
                                />
                            ) : (
                                <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-gray-400">
                                    {pdfError
                                        ? `Impossible d’afficher le PDF : ${pdfError}`
                                        : "Aucun PDF disponible. Corrige le Typst puis recompile."}
                                </div>
                            )}
                        </section>
                    </>
                )}
            </main>

            <ApiKeyMissingPopup
                open={apiKeyModalProvider !== null}
                onClose={() => setApiKeyModalProvider(null)}
            />
        </div>
    );
}
