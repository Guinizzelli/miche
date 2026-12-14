"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Clipboard, Loader2, RefreshCw, Sparkles } from "lucide-react";
import {
    createProjectStyleDraft,
    createProjectStyleDraftV1,
    getProjectStyleDraft,
    getProjectStyleDraftV1,
    listProjectStyleDraftProfileSets,
    listProjectStyleDraftV1Runs,
    listProjectStyleDrafts,
    retryProjectStyleDraftV1,
    selectProjectStyleDraftV1Variant,
    type ProjectStyleDraft,
    type ProjectStyleDraftProfileSet,
    type ProjectStyleDraftSummary,
  type ProjectStyleDraftV1,
  type ProjectStyleDraftV1Pass,
    type ProjectStyleDraftV1Summary,
  type ProjectStyleAxis,
} from "@/app/lib/mikeApi";
import type { ProjectStyleDraftApi } from "@/app/lib/styleDraftApi";
import { Modal } from "@/app/components/modals/Modal";
import { notifyError } from "@/app/lib/userFacingError";
import { cn } from "@/app/lib/utils";

const DEFAULT_STYLE_DRAFT_API: ProjectStyleDraftApi = {
    createProjectStyleDraft,
    createProjectStyleDraftV1,
    getProjectStyleDraft,
    getProjectStyleDraftV1,
    listProjectStyleDraftProfileSets,
    listProjectStyleDraftV1Runs,
    listProjectStyleDrafts,
    retryProjectStyleDraftV1,
    selectProjectStyleDraftV1Variant,
};

const STYLE_AXIS_LABELS: Record<ProjectStyleAxis, string> = {
    vanilla: "Analyse libre",
    styleprism: "StylePrism",
    musicalite: "Musicalité et prosodie",
    finesse_lexicale: "Finesse lexicale",
    interactions_stylistiques: "Interactions stylistiques",
};

function profileSetKey(item: ProjectStyleDraftProfileSet): string {
    return JSON.stringify([item.extraction_run_id, item.corpus_hash, item.model_id, item.prompt_version]);
}

function runStatusLabel(status: ProjectStyleDraftV1["status"]): string {
    return {
        queued: "En attente",
        running: "Analyse en cours",
        awaiting_selection: "Votre choix est attendu",
        completed: "Parcours terminé",
        failed: "Étape à reprendre",
    }[status];
}

export function ProjectStyleDraftModal({
    open,
    onClose,
    projectId,
    api = DEFAULT_STYLE_DRAFT_API,
    initialMode = "instruction",
    initialInput = "",
}: {
    open: boolean;
    onClose: () => void;
    projectId: string;
    api?: ProjectStyleDraftApi;
    initialMode?: ProjectStyleDraft["mode"];
    initialInput?: string;
}) {
    const [mode, setMode] = useState<ProjectStyleDraft["mode"]>(initialMode);
    const [input, setInput] = useState(initialInput);
    const [draft, setDraft] = useState<ProjectStyleDraft | null>(null);
    const [history, setHistory] = useState<ProjectStyleDraftSummary[]>([]);
    const [profileSets, setProfileSets] = useState<ProjectStyleDraftProfileSet[]>([]);
    const [profileSetsLoading, setProfileSetsLoading] = useState(false);
    const [selectedProfileKey, setSelectedProfileKey] = useState("");
    const [selectedAxes, setSelectedAxes] = useState<ProjectStyleAxis[]>([]);
    const [emphasizeMusicality, setEmphasizeMusicality] = useState(false);
    const [v1Run, setV1Run] = useState<ProjectStyleDraftV1 | null>(null);
    const [v1History, setV1History] = useState<ProjectStyleDraftV1Summary[]>([]);
    const [startingV1, setStartingV1] = useState(false);
    const [choosingVariant, setChoosingVariant] = useState<string | null>(null);
    const [generating, setGenerating] = useState(false);
    const [loadingId, setLoadingId] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const refreshHistory = useCallback(async () => {
        try {
            setHistory(await api.listProjectStyleDrafts(projectId));
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        }
    }, [api, projectId]);

    const refreshProfileSets = useCallback(async () => {
        setProfileSetsLoading(true);
        try {
            const sets = await api.listProjectStyleDraftProfileSets(projectId);
            setProfileSets(sets);
            setSelectedProfileKey((current) => sets.some((item) => profileSetKey(item) === current)
                ? current
                : (sets[0] ? profileSetKey(sets[0]) : ""));
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setProfileSetsLoading(false);
        }
    }, [api, projectId]);

    useEffect(() => {
        if (open) {
            void refreshHistory();
            void refreshProfileSets();
        }
    }, [open, refreshHistory, refreshProfileSets]);

    useEffect(() => {
        if (!open || !draft?.id || draft.status !== "completed") {
            setV1History([]);
            return;
        }
        let active = true;
        void api.listProjectStyleDraftV1Runs(projectId, draft.id).then((runs) => {
            if (active) setV1History(runs);
        }).catch((error) => {
            if (active) notifyError(error, { operation: "projects.manage" });
        });
        return () => { active = false; };
    }, [api, open, projectId, draft?.id, draft?.status]);

    const selectedProfileSet = profileSets.find((item) => profileSetKey(item) === selectedProfileKey) ?? null;

    useEffect(() => {
        if (!selectedProfileSet) {
            setSelectedAxes([]);
            setEmphasizeMusicality(false);
            return;
        }
        setSelectedAxes((current) => {
            const available = current.filter((axis) => selectedProfileSet.axes.includes(axis));
            return available.length > 0 ? available : selectedProfileSet.axes.slice(0, 1);
        });
        if (!selectedProfileSet.axes.includes("musicalite")) setEmphasizeMusicality(false);
    }, [selectedProfileSet]);

    const polledRunId = v1Run?.id;
    const polledRunStatus = v1Run?.status;
    useEffect(() => {
        if (!open || !polledRunId || !polledRunStatus || !["queued", "running"].includes(polledRunStatus)) return;
        let active = true;
        const timer = window.setInterval(() => {
            void api.getProjectStyleDraftV1(projectId, polledRunId).then((updated) => {
                if (active) {
                    setV1Run(updated);
                    setV1History((current) => current.map((item) => item.id === updated.id ? {
                        ...item,
                        status: updated.status,
                        selected_axes: updated.selected_axes,
                        current_pass_index: updated.current_pass_index,
                        model_id: updated.model_id,
                        updated_at: updated.updated_at,
                        error_code: updated.error_code,
                    } : item));
                }
            }).catch((error) => {
                if (active) notifyError(error, { operation: "projects.manage" });
            });
        }, 1_500);
        return () => { active = false; window.clearInterval(timer); };
    }, [api, open, projectId, polledRunId, polledRunStatus]);

    const create = async () => {
        setGenerating(true);
        setDraft(null);
        try {
            const created = await api.createProjectStyleDraft({ projectId, mode, input });
            setDraft(created);
            setV1Run(null);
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
            const saved = await api.getProjectStyleDraft(projectId, item.id);
            setDraft(saved);
            setV1Run(null);
            setMode(saved.mode);
            setInput(saved.original_input);
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setLoadingId(null);
        }
    };

    const openSavedV1Run = async (item: ProjectStyleDraftV1Summary) => {
        setLoadingId(item.id);
        try {
            setV1Run(await api.getProjectStyleDraftV1(projectId, item.id));
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setLoadingId(null);
        }
    };

    const startV1 = async () => {
        if (!draft?.v0_text || !selectedProfileSet || selectedAxes.length === 0) return;
        setStartingV1(true);
        setV1Run(null);
        try {
            const run = await api.createProjectStyleDraftV1({
                projectId,
                draftId: draft.id,
                profileCorpusHash: selectedProfileSet.corpus_hash,
                profileModelId: selectedProfileSet.model_id,
                profilePromptVersion: selectedProfileSet.prompt_version,
                profileExtractionRunId: selectedProfileSet.extraction_run_id,
                axes: selectedAxes,
                emphasizeMusicality,
            });
            setV1Run(run);
            setV1History(await api.listProjectStyleDraftV1Runs(projectId, draft.id));
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setStartingV1(false);
        }
    };

    const chooseV1Variant = async (pass: ProjectStyleDraftV1Pass, variantId: "original" | "variant_1" | "variant_2") => {
        if (!v1Run) return;
        setChoosingVariant(`${pass.id}:${variantId}`);
        try {
            const updated = await api.selectProjectStyleDraftV1Variant({
                projectId,
                runId: v1Run.id,
                passId: pass.id,
                variantId,
            });
            setV1Run(updated);
            setV1History(await api.listProjectStyleDraftV1Runs(projectId, v1Run.source_draft_id));
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setChoosingVariant(null);
        }
    };

    const retryV1 = async () => {
        if (!v1Run) return;
        setStartingV1(true);
        try {
            setV1Run(await api.retryProjectStyleDraftV1(projectId, v1Run.id));
            setV1History(await api.listProjectStyleDraftV1Runs(projectId, v1Run.source_draft_id));
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setStartingV1(false);
        }
    };

    const copyV1Result = async () => {
        if (!v1Run?.current_text) return;
        try {
            await navigator.clipboard.writeText(v1Run.current_text);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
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
            breadcrumbs={["Rédaction stylistique", "V0 · V1"]}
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
                            onClick={() => { setMode(value); setDraft(null); setV1Run(null); }}
                            className={cn("rounded px-3 py-1.5 text-sm", mode === value ? "bg-gray-900 text-white" : "text-gray-700 hover:bg-app-surface-hover")}
                        >{value === "instruction" ? "Depuis une consigne" : "Depuis un brouillon"}</button>)}
                    </div>
                    <label className="block space-y-1.5">
                        <span className="text-sm font-medium text-gray-800">{mode === "instruction" ? "Consigne originale" : "Brouillon original"}</span>
                        <textarea
                            value={input}
                            onChange={(event) => { setInput(event.target.value); setDraft(null); setV1Run(null); }}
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

                {draft?.status === "completed" && draft.v0_text && <section className="space-y-4 border-t border-gray-200 pt-4">
                    <div>
                        <h2 className="font-serif text-lg text-gray-900">V1 · Révision axe par axe</h2>
                        <p className="mt-1 text-sm text-gray-600">Chaque étape propose un diagnostic et jusqu’à deux versions. Tu choisis avant que l’axe suivant ne commence.</p>
                    </div>

                    {v1History.length > 0 && <div className="space-y-2">
                        <h3 className="text-sm font-medium text-gray-800">Sessions V1 enregistrées</h3>
                        <div className="flex gap-2 overflow-x-auto pb-1">
                            {v1History.map((item) => <button
                                key={item.id}
                                type="button"
                                onClick={() => void openSavedV1Run(item)}
                                disabled={loadingId === item.id}
                                aria-pressed={v1Run?.id === item.id}
                                className={cn("min-w-48 max-w-64 rounded-md border px-3 py-2 text-left text-sm disabled:opacity-60", v1Run?.id === item.id ? "border-gray-500 bg-app-surface-active/40" : "border-gray-200 hover:bg-app-surface-hover")}
                            >
                                <span className="block truncate font-medium text-gray-800">{item.selected_axes.map((axis) => STYLE_AXIS_LABELS[axis]).join(" → ")}</span>
                                <span className="mt-1 block text-xs text-gray-500">{runStatusLabel(item.status)} · {new Date(item.created_at).toLocaleString()}</span>
                            </button>)}
                        </div>
                    </div>}

                    {!v1Run && <div className="space-y-3">
                        <label className="block space-y-1.5">
                            <span className="text-sm font-medium text-gray-800">Profil stylistique enregistré</span>
                            <select
                                value={selectedProfileKey}
                                onChange={(event) => setSelectedProfileKey(event.target.value)}
                                disabled={profileSetsLoading || profileSets.length === 0}
                                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-gray-200"
                            >
                                {profileSets.length === 0 && <option value="">Aucun profil disponible</option>}
                                {profileSets.map((item) => <option key={profileSetKey(item)} value={profileSetKey(item)}>
                                    {new Date(item.latest_created_at).toLocaleDateString()} · {item.model_id} · {item.prompt_version} · {item.axes.map((axis) => STYLE_AXIS_LABELS[axis]).join(", ")}
                                </option>)}
                            </select>
                        </label>
                        {profileSetsLoading && <p className="text-sm text-gray-500">Chargement des profils…</p>}
                        {!profileSetsLoading && profileSets.length === 0 && <p className="text-sm text-gray-600">Lance d’abord l’extraction stylistique sur des textes du projet, puis crée les profils par axe.</p>}

                        {selectedProfileSet && <fieldset className="space-y-2">
                            <legend className="text-sm font-medium text-gray-800">Axes à traiter (coche-les dans l’ordre souhaité)</legend>
                            <div className="grid gap-2 sm:grid-cols-2">
                                {selectedProfileSet.axes.map((axis) => <label key={axis} className="flex items-center gap-2 text-sm text-gray-800">
                                    <input
                                        type="checkbox"
                                        checked={selectedAxes.includes(axis)}
                                        onChange={(event) => setSelectedAxes((current) => event.target.checked
                                            ? [...current, axis]
                                            : current.filter((item) => item !== axis))}
                                        className="h-4 w-4 rounded border-gray-300 text-gray-900 focus:ring-gray-400"
                                    />
                                    {STYLE_AXIS_LABELS[axis]}
                                </label>)}
                            </div>
                            {selectedAxes.length > 0 && <p className="text-xs text-gray-500">Ordre : {selectedAxes.map((axis) => STYLE_AXIS_LABELS[axis]).join(" → ")}</p>}
                        </fieldset>}

                        {selectedAxes.includes("musicalite") && <label className="flex items-start gap-2 text-sm text-gray-700">
                            <input
                                type="checkbox"
                                checked={emphasizeMusicality}
                                onChange={(event) => setEmphasizeMusicality(event.target.checked)}
                                className="mt-0.5 h-4 w-4 rounded border-gray-300 text-gray-900 focus:ring-gray-400"
                            />
                            Accentuer légèrement l’attention à la musicalité
                        </label>}

                        <button
                            type="button"
                            onClick={() => void startV1()}
                            disabled={startingV1 || !selectedProfileSet || selectedAxes.length === 0}
                            className="inline-flex items-center gap-2 rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {startingV1 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                            Lancer la révision
                        </button>
                    </div>}

                    {v1Run && <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2">
                            <div>
                                <p className="text-sm font-medium text-gray-900">{runStatusLabel(v1Run.status)}</p>
                                <p className="text-xs text-gray-500">{v1Run.model_id} · {v1Run.prompt_version} · {v1Run.selected_axes.map((axis) => STYLE_AXIS_LABELS[axis]).join(" → ")}</p>
                            </div>
                            {v1Run.status === "completed" && <button type="button" onClick={() => void copyV1Result()} className="inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-app-surface-hover">
                                {copied ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}
                                {copied ? "Copié" : "Copier le texte final"}
                            </button>}
                        </div>

                        <ol className="space-y-1 text-sm text-gray-600">
                            {v1Run.passes.map((pass) => <li key={pass.id} className="flex items-center gap-2">
                                <span aria-hidden="true" className={cn("h-2 w-2 rounded-full", pass.status === "completed" ? "bg-emerald-500" : pass.status === "failed" ? "bg-red-500" : pass.status === "awaiting_selection" ? "bg-blue-500" : "bg-gray-300")} />
                                {pass.axis_label} · {pass.status === "completed" ? `choix : ${pass.selected_variant_id === "original" ? "original" : pass.selected_variant_id}` : pass.status === "awaiting_selection" ? "à choisir" : pass.status === "running" ? "en cours" : pass.status === "failed" ? "échec" : "à venir"}
                            </li>)}
                        </ol>

                        {v1Run.status === "queued" || v1Run.status === "running" ? <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" />Préparation du diagnostic de l’axe courant…</p> : null}

                        {v1Run.status === "failed" && <div className="space-y-2" role="alert">
                            <p className="text-sm text-red-700">Cette étape n’a pas abouti ({v1Run.error_code ?? "erreur"}). Les choix déjà enregistrés restent conservés.</p>
                            <button type="button" onClick={() => void retryV1()} disabled={startingV1} className="inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-app-surface-hover disabled:opacity-50">
                                {startingV1 ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Réessayer cette étape
                            </button>
                        </div>}

                        {v1Run.status === "awaiting_selection" && v1Run.passes[v1Run.current_pass_index] && (() => {
                            const pass = v1Run.passes[v1Run.current_pass_index];
                            const isChoosing = choosingVariant?.startsWith(`${pass.id}:`) ?? false;
                            return <section className="space-y-3 rounded-md border border-gray-200 p-3">
                                <div>
                                    <h3 className="font-medium text-gray-900">Étape {pass.pass_index + 1} · {pass.axis_label}</h3>
                                    <p className="mt-1 text-sm text-gray-700">{pass.diagnosis?.overall_assessment}</p>
                                </div>
                                {pass.diagnosis?.issues.length ? <div className="space-y-2">
                                    <h4 className="text-xs font-semibold uppercase text-gray-500">Points repérés dans le texte</h4>
                                    {pass.diagnosis.issues.map((issue) => <div key={issue.issue_id} className="border-l-2 border-gray-300 pl-3 text-sm">
                                        <p className="font-medium text-gray-800">« {issue.quote} »</p>
                                        <p className="text-gray-600">{issue.diagnosis}</p>
                                        <p className="text-gray-500">Piste : {issue.suggested_direction}</p>
                                    </div>)}
                                </div> : <p className="text-sm text-gray-600">Aucun changement n’est justifié par cet axe; l’original reste proposé.</p>}
                                {pass.diagnosis?.preserve.length ? <p className="text-sm text-gray-600"><span className="font-medium">À préserver : </span>{pass.diagnosis.preserve.join(" · ")}</p> : null}

                                <div className="space-y-3">
                                    <div className="space-y-2 rounded-md border border-gray-200 p-3">
                                        <h4 className="text-sm font-medium text-gray-900">Texte original</h4>
                                        <details>
                                            <summary className="cursor-pointer text-sm text-blue-700">Afficher le texte</summary>
                                            <textarea readOnly value={pass.input_text ?? ""} rows={7} className="mt-2 w-full resize-y rounded-md border border-gray-200 bg-white px-3 py-2 text-sm leading-relaxed text-gray-900" />
                                        </details>
                                        <button type="button" onClick={() => void chooseV1Variant(pass, "original")} disabled={Boolean(choosingVariant)} className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-800 hover:bg-app-surface-hover disabled:opacity-50">
                                            {isChoosing && choosingVariant === `${pass.id}:original` ? "Enregistrement…" : "Garder l’original et continuer"}
                                        </button>
                                    </div>
                                    {pass.variants.map((variant) => <div key={variant.id} className="space-y-2 rounded-md border border-gray-200 p-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <h4 className="text-sm font-medium text-gray-900">Proposition {variant.id === "variant_1" ? "A" : "B"}</h4>
                                            <span className="text-xs text-gray-500">{variant.content_integrity === "needs_review" ? "Contenu à vérifier attentivement" : "Aucun écart signalé par le modèle; à vérifier"}</span>
                                        </div>
                                        <p className="text-sm text-gray-600">{variant.rationale}</p>
                                        <textarea readOnly value={variant.text} aria-label={`Texte de la proposition ${variant.id}`} rows={8} className="w-full resize-y rounded-md border border-gray-200 bg-white px-3 py-2 text-sm leading-relaxed text-gray-900" />
                                        <button type="button" onClick={() => void chooseV1Variant(pass, variant.id)} disabled={Boolean(choosingVariant)} className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-800 hover:bg-app-surface-hover disabled:opacity-50">
                                            {isChoosing && choosingVariant === `${pass.id}:${variant.id}` ? "Enregistrement…" : `Choisir la proposition ${variant.id === "variant_1" ? "A" : "B"} et continuer`}
                                        </button>
                                    </div>)}
                                </div>
                                <p className="text-xs text-gray-500">Le choix est éditorial, pas un score automatique. Relis le texte pour vérifier le sens et les faits.</p>
                            </section>;
                        })()}

                        {v1Run.status === "completed" && <div className="space-y-2">
                            <h3 className="font-medium text-gray-900">Texte après les axes sélectionnés</h3>
                            <textarea readOnly value={v1Run.current_text} aria-label="Texte final de la révision V1" rows={14} className="w-full resize-y rounded-md border border-gray-200 bg-white px-3 py-3 text-sm leading-relaxed text-gray-900" />
                            <p className="text-xs text-gray-500">Aucun score de fidélité stylistique n’est calculé; les choix et les étapes restent visibles pour comparaison.</p>
                        </div>}
                    </div>}
                </section>}
            </div>
        </Modal>
    );
}
