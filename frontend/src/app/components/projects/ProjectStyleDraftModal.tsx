"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Clipboard, Loader2, Sparkles } from "lucide-react";
import {
    createProjectStyleDraft,
    getProjectStyleDraft,
    listProjectStyleDrafts,
    type ProjectStyleDraft,
    type ProjectStyleDraftSummary,
} from "@/app/lib/mikeApi";
import { Modal } from "@/app/components/modals/Modal";
import { notifyError } from "@/app/lib/userFacingError";
import { cn } from "@/app/lib/utils";

export function ProjectStyleDraftModal({
    open,
    onClose,
    projectId,
}: {
    open: boolean;
    onClose: () => void;
    projectId: string;
}) {
    const [mode, setMode] = useState<ProjectStyleDraft["mode"]>("instruction");
    const [input, setInput] = useState("");
    const [draft, setDraft] = useState<ProjectStyleDraft | null>(null);
    const [history, setHistory] = useState<ProjectStyleDraftSummary[]>([]);
    const [generating, setGenerating] = useState(false);
    const [loadingId, setLoadingId] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const refreshHistory = useCallback(async () => {
        try {
            setHistory(await listProjectStyleDrafts(projectId));
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        }
    }, [projectId]);

    useEffect(() => {
        if (open) void refreshHistory();
    }, [open, refreshHistory]);

    const create = async () => {
        setGenerating(true);
        setDraft(null);
        try {
            const created = await createProjectStyleDraft({ projectId, mode, input });
            setDraft(created);
            await refreshHistory();
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setGenerating(false);
        }
    };

    const openSavedDraft = async (item: ProjectStyleDraftSummary) => {
        setLoadingId(item.id);
        try {
            const saved = await getProjectStyleDraft(projectId, item.id);
            setDraft(saved);
            setMode(saved.mode);
            setInput(saved.original_input);
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setLoadingId(null);
        }
    };

    const copyResult = async () => {
        if (!draft?.v0_text) return;
        try {
            await navigator.clipboard.writeText(draft.v0_text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        }
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            keepMounted
            size="lg"
            className="h-[min(800px,calc(100vh-2rem))]"
            breadcrumbs={["Rédaction stylistique", "V0"]}
            cancelAction={{ label: "Fermer", onClick: onClose }}
            primaryAction={{
                label: generating ? "Rédaction…" : "Créer le V0",
                icon: generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />,
                disabled: generating || !input.trim() || input.length > 60_000,
                onClick: create,
            }}
        >
            <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4">
                {history.length > 0 && <section className="space-y-2">
                    <h2 className="font-serif text-base text-gray-900">Rédactions récentes</h2>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                        {history.slice(0, 5).map((item) => <button
                            key={item.id}
                            type="button"
                            onClick={() => void openSavedDraft(item)}
                            disabled={loadingId === item.id}
                            className="min-w-44 max-w-64 rounded-md border border-gray-200 px-3 py-2 text-left hover:bg-app-surface-hover disabled:opacity-60"
                        >
                            <span className="block text-xs text-gray-500">{item.mode === "draft" ? "Brouillon" : "Consigne"} · {new Date(item.created_at).toLocaleString()}</span>
                            <span className="mt-1 block truncate text-sm text-gray-800">{item.preview}</span>
                        </button>)}
                    </div>
                </section>}

                <section className="space-y-3">
                    <div className="inline-flex rounded-md border border-gray-200 p-1" role="group" aria-label="Source du V0">
                        {(["instruction", "draft"] as const).map((value) => <button
                            key={value}
                            type="button"
                            aria-pressed={mode === value}
                            onClick={() => { setMode(value); setDraft(null); }}
                            className={cn("rounded px-3 py-1.5 text-sm", mode === value ? "bg-gray-900 text-white" : "text-gray-700 hover:bg-app-surface-hover")}
                        >{value === "instruction" ? "Depuis une consigne" : "Depuis un brouillon"}</button>)}
                    </div>
                    <label className="block space-y-1.5">
                        <span className="text-sm font-medium text-gray-800">{mode === "instruction" ? "Consigne originale" : "Brouillon original"}</span>
                        <textarea
                            value={input}
                            onChange={(event) => { setInput(event.target.value); setDraft(null); }}
                            maxLength={60_000}
                            rows={7}
                            className="w-full resize-y rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm leading-relaxed text-gray-900 outline-none focus:border-gray-500 focus:ring-2 focus:ring-gray-200"
                            placeholder={mode === "instruction" ? "Décris le texte à rédiger…" : "Colle le texte à conserver comme base…"}
                        />
                        <span className="block text-right text-xs text-gray-500">{input.length.toLocaleString()} / 60 000</span>
                    </label>
                </section>

                {draft && <section className="space-y-3 border-t border-gray-200 pt-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <h2 className="font-serif text-lg text-gray-900">V0 · {draft.mode === "draft" ? "brouillon conservé" : "base sémantique"}</h2>
                            <p className="text-xs text-gray-500">{draft.mode === "draft" ? "Aucun appel de rédaction" : `${draft.model_id ?? "Modèle indisponible"} · ${draft.prompt_version} · ${draft.duration_ms} ms`}</p>
                        </div>
                        {draft.v0_text && <button type="button" onClick={() => void copyResult()} className="inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-app-surface-hover">
                            {copied ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}
                            {copied ? "Copié" : "Copier"}
                        </button>}
                    </div>
                    {draft.status === "failed" && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                        Le premier jet n’a pas pu être validé ({draft.error_code ?? "erreur inconnue"}). La demande originale est conservée; relance la génération.
                    </p>}
                    {draft.status === "failed" && draft.raw_result && <details>
                        <summary className="cursor-pointer text-sm text-blue-700">Réponse brute conservée</summary>
                        <pre className="mt-2 whitespace-pre-wrap rounded-md bg-app-surface-active/50 p-3 text-xs text-gray-700">{draft.raw_result}</pre>
                    </details>}
                    {draft.v0_text && <textarea
                        readOnly
                        value={draft.v0_text}
                        aria-label="Texte V0"
                        rows={12}
                        className="w-full resize-y rounded-lg border border-gray-200 bg-white px-3 py-3 text-sm leading-relaxed text-gray-900"
                    />}
                    {draft.content_constraints.length > 0 && <div>
                        <h3 className="text-xs font-semibold uppercase text-gray-500">Contraintes de contenu</h3>
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-gray-700">{draft.content_constraints.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
                    </div>}
                    {draft.uncertainties.length > 0 && <div>
                        <h3 className="text-xs font-semibold uppercase text-gray-500">À vérifier</h3>
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-gray-700">{draft.uncertainties.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
                    </div>}
                    <details>
                        <summary className="cursor-pointer text-sm text-blue-700">Demande originale</summary>
                        <pre className="mt-2 whitespace-pre-wrap rounded-md bg-app-surface-active/50 p-3 text-sm text-gray-700">{draft.original_input}</pre>
                    </details>
                </section>}
            </div>
        </Modal>
    );
}
