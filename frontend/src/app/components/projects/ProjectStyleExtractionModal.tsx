"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RotateCcw, Sparkles } from "lucide-react";
import type { Document } from "@/app/components/shared/types";
import {
    createProjectStyleExtraction,
    createProjectStyleProfiles,
    getProjectStyleExtraction,
    listProjectStyleExtractions,
    retryProjectStyleExtraction,
    type ProjectStyleAxis,
    type ProjectStyleExtractionRun,
    type ProjectStyleExtractionSummary,
} from "@/app/lib/mikeApi";
import { Modal } from "@/app/components/modals/Modal";
import { notifyError } from "@/app/lib/userFacingError";
import { TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { cn } from "@/app/lib/utils";

const AXES: { id: ProjectStyleAxis; label: string }[] = [
    { id: "vanilla", label: "Analyse libre" },
    { id: "styleprism", label: "StylePrism" },
    { id: "musicalite", label: "Musicalité et prosodie" },
    { id: "finesse_lexicale", label: "Finesse lexicale" },
    { id: "interactions_stylistiques", label: "Interactions stylistiques" },
];

function statusLabel(status: ProjectStyleExtractionRun["status"]) {
    if (status === "queued") return "En attente";
    if (status === "running") return "En cours";
    if (status === "partial") return "Partiel";
    if (status === "failed") return "Échec";
    return "Terminé";
}

function durationLabel(value: number | null) {
    if (value == null) return null;
    return value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} s`;
}

function confidenceLabel(value: "low" | "medium" | "high") {
    if (value === "high") return "Observation bien étayée dans ce texte";
    if (value === "medium") return "Observation plausible dans ce texte";
    return "Observation fragile dans ce texte";
}

export function ProjectStyleExtractionModal({
    open,
    onClose,
    projectId,
    documents,
}: {
    open: boolean;
    onClose: () => void;
    projectId: string;
    documents: Document[];
}) {
    const readyDocuments = useMemo(
        () => documents.filter((document) => document.status === "ready"),
        [documents],
    );
    const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);
    const [selectedAxes, setSelectedAxes] = useState<ProjectStyleAxis[]>(
        AXES.map((axis) => axis.id),
    );
    const [runId, setRunId] = useState<string | null>(null);
    const [run, setRun] = useState<ProjectStyleExtractionRun | null>(null);
    const [history, setHistory] = useState<ProjectStyleExtractionSummary[]>([]);
    const [starting, setStarting] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [buildingProfiles, setBuildingProfiles] = useState(false);
    const [profileMessage, setProfileMessage] = useState<string | null>(null);
    const [pollVersion, setPollVersion] = useState(0);
    const [pollError, setPollError] = useState(false);

    useEffect(() => {
        if (!open) return;
        setSelectedDocumentIds((current) => current.length
            ? current.filter((id) => readyDocuments.some((doc) => doc.id === id))
            : readyDocuments.slice(0, 5).map((doc) => doc.id));
    }, [open, readyDocuments]);

    useEffect(() => {
        if (!open || runId) return;
        let active = true;
        listProjectStyleExtractions(projectId)
            .then((rows) => active && setHistory(rows))
            .catch((error) => active && notifyError(error, { operation: "projects.manage" }));
        return () => { active = false; };
    }, [open, projectId, runId, pollVersion]);

    useEffect(() => {
        if (!open || !runId) return;
        let active = true;
        let timer: number | undefined;
        let delay = 2500;
        const poll = async () => {
            try {
                const next = await getProjectStyleExtraction(projectId, runId);
                if (!active) return;
                setRun(next);
                setPollError(false);
                delay = 2500;
                if (next.counts.queued + next.counts.running === 0) return;
            } catch {
                if (!active) return;
                setPollError(true);
                delay = Math.min(delay * 2, 15_000);
            }
            if (active) timer = window.setTimeout(() => void poll(), delay);
        };
        void poll();
        return () => {
            active = false;
            if (timer != null) window.clearTimeout(timer);
        };
    }, [open, projectId, runId]);

    const toggleDocument = (id: string) => {
        setSelectedDocumentIds((current) => current.includes(id)
            ? current.filter((item) => item !== id)
            : [...current, id]);
    };

    const toggleAxis = (id: ProjectStyleAxis) => {
        setSelectedAxes((current) => current.includes(id)
            ? current.filter((item) => item !== id)
            : [...current, id]);
    };

    const start = async () => {
        setStarting(true);
        try {
            const created = await createProjectStyleExtraction({
                projectId,
                documentIds: selectedDocumentIds,
                axes: selectedAxes,
            });
            setRunId(created.id);
            setRun(null);
            setPollError(false);
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setStarting(false);
        }
    };

    const retry = async () => {
        if (!runId) return;
        setRetrying(true);
        try {
            await retryProjectStyleExtraction(projectId, runId);
            const next = await getProjectStyleExtraction(projectId, runId);
            setRun(next);
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setRetrying(false);
        }
    };

    const buildProfiles = async () => {
        if (!runId) return;
        setBuildingProfiles(true);
        setProfileMessage(null);
        try {
            const result = await createProjectStyleProfiles(projectId, runId);
            const unavailable = result.unavailable_axes.map((axis) => AXES.find((item) => item.id === axis)?.label ?? axis);
            setProfileMessage([
                result.queued ? `${result.queued} profil(s) lancé(s)` : null,
                result.reused ? `${result.reused} profil(s) déjà disponible(s) ou en cours` : null,
                unavailable.length ? `Sans preuve vérifiée : ${unavailable.join(", ")}` : null,
            ].filter(Boolean).join(" · ") || "Aucun profil constructible avec les preuves disponibles.");
            const next = await getProjectStyleExtraction(projectId, runId);
            setRun(next);
            setPollVersion((version) => version + 1);
        } catch (error) {
            notifyError(error, { operation: "projects.manage" });
        } finally {
            setBuildingProfiles(false);
        }
    };

    const openSavedRun = (id: string) => {
        setRunId(id);
        setRun(null);
        setPollError(false);
    };

    const startNewRun = () => {
        setRunId(null);
        setRun(null);
        setPollError(false);
    };

    const profiles = run?.profiles ?? [];
    const profileActive = profiles.some((profile) => profile.status === "queued" || profile.status === "running");
    const isActive = !!run && (run.counts.queued + run.counts.running > 0 || profileActive);
    const failedCount = run?.counts.failed ?? 0;
    const hasVerifiedObservations = !!run?.results.some((result) => (result.parsed_result?.observations.length ?? 0) > 0);
    const profileEvidence = new Map((run?.results ?? []).flatMap((result) => (result.parsed_result?.observations ?? []).map((observation) => [
        observation.observation_id,
        { documentName: result.document_name, fact: observation.fact },
    ] as const)));

    return (
        <Modal
            open={open}
            onClose={onClose}
            keepMounted
            size="lg"
            className="h-[min(780px,calc(100vh-2rem))]"
            breadcrumbs={["Analyse stylistique"]}
            cancelAction={{ label: "Fermer", onClick: onClose }}
            primaryAction={runId ? undefined : {
                label: starting ? "Démarrage…" : "Lancer l’analyse",
                icon: starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />,
                disabled: starting || selectedDocumentIds.length === 0 || selectedDocumentIds.length > 20 || selectedAxes.length === 0,
                onClick: start,
            }}
            secondaryAction={runId && failedCount > 0 ? {
                label: retrying ? "Relance…" : "Relancer les échecs",
                icon: retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />,
                disabled: retrying || !!isActive,
                onClick: retry,
            } : undefined}
            footerStatus={run ? `${statusLabel(run.status)} · ${run.counts.completed}/${run.results.length} · ${run.counts.failed} échec(s)${profiles.length ? ` · profils ${profiles.filter((profile) => profile.status === "completed").length}/${profiles.length}` : ""}` : undefined}
        >
            <div className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto px-5 py-4">
                {!runId ? (
                    <>
                        {history.length > 0 && <section className="space-y-2">
                            <h2 className="font-serif text-lg text-gray-900">Analyses récentes</h2>
                            <div className="divide-y divide-gray-200 rounded-xl border border-gray-200">
                                {history.slice(0, 4).map((item) => <button key={item.id} type="button" onClick={() => openSavedRun(item.id)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-app-surface-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px]">
                                    <span className="min-w-0">
                                        <span className="block text-sm text-gray-800">{new Date(item.created_at).toLocaleString()}</span>
                                        <span className="block truncate text-xs text-gray-500">{item.model_id} · {item.counts.completed}/{Object.values(item.counts).reduce((sum, value) => sum + value, 0)} terminées</span>
                                    </span>
                                    <span className="shrink-0 text-xs text-gray-500">{statusLabel(item.status)}</span>
                                </button>)}
                            </div>
                        </section>}
                        <section className="space-y-2">
                            <h2 className="font-serif text-lg text-gray-900">Documents du corpus</h2>
                            <p className="text-sm text-gray-500">Chaque document est analysé séparément. Sélectionne jusqu’à 20 documents.</p>
                            <div className="max-h-52 divide-y divide-gray-200 overflow-y-auto rounded-xl border border-gray-200">
                                {readyDocuments.length === 0 ? (
                                    <p className="px-3 py-4 text-sm text-gray-500">Aucun document prêt dans cette vue du projet.</p>
                                ) : readyDocuments.map((document) => (
                                    <label key={document.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-app-surface-hover">
                                        <input
                                            type="checkbox"
                                            className={TABLE_CHECKBOX_CLASS}
                                            checked={selectedDocumentIds.includes(document.id)}
                                            onChange={() => toggleDocument(document.id)}
                                        />
                                        <span className="min-w-0 text-sm text-gray-700 [overflow-wrap:anywhere]">{document.filename}</span>
                                    </label>
                                ))}
                            </div>
                            <p className={cn("text-xs", selectedDocumentIds.length > 20 ? "text-red-600" : "text-gray-500")}>
                                {selectedDocumentIds.length} document(s) sélectionné(s)
                            </p>
                        </section>
                        <section className="space-y-2">
                            <h2 className="font-serif text-lg text-gray-900">Dimensions à analyser</h2>
                            <div className="grid gap-x-5 gap-y-1 sm:grid-cols-2">
                                {AXES.map((axis) => (
                                    <label key={axis.id} className="flex min-h-10 cursor-pointer items-center gap-3 text-sm text-gray-700">
                                        <input
                                            type="checkbox"
                                            className={TABLE_CHECKBOX_CLASS}
                                            checked={selectedAxes.includes(axis.id)}
                                            onChange={() => toggleAxis(axis.id)}
                                        />
                                        {axis.label}
                                    </label>
                                ))}
                            </div>
                        </section>
                    </>
                ) : (
                    <section className="space-y-3">
                        {run ? (
                            <>
                                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-gray-200 pb-3">
                                    <div>
                                        <h2 className="font-serif text-lg text-gray-900">Résultats indépendants</h2>
                                        <p className="text-xs text-gray-500">Modèle : {run.model_id} · Prompts : {run.prompt_version}</p>
                                    </div>
                                    <div className="flex items-center gap-3">
                                        {isActive ? <span className="inline-flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />{profileActive && run.counts.queued + run.counts.running === 0 ? "Profil en cours" : statusLabel(run.status)}</span> : <span className="text-sm text-gray-500">{statusLabel(run.status)}</span>}
                                        {!isActive && <button type="button" className="text-sm text-blue-700 underline-offset-2 hover:underline" onClick={startNewRun}>Nouvelle extraction</button>}
                                    </div>
                                </div>
                                {pollError && <p role="status" className="text-xs text-amber-700">Impossible d’actualiser pour le moment. Nouvelle tentative automatique en cours.</p>}
                                {!isActive && hasVerifiedObservations && <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2.5">
                                    <div className="min-w-0">
                                        <h3 className="text-sm font-medium text-gray-800">Profils stylistiques par axe</h3>
                                        <p className="text-xs text-gray-500">Les citations sont vérifiées avant synthèse; aucun axe n’est mélangé.</p>
                                        {profileMessage && <p role="status" className="mt-1 text-xs text-gray-600">{profileMessage}</p>}
                                    </div>
                                    <button type="button" onClick={buildProfiles} disabled={buildingProfiles} className="inline-flex shrink-0 items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 hover:bg-app-surface-hover disabled:cursor-not-allowed disabled:opacity-60">
                                        {buildingProfiles ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                                        Construire les profils
                                    </button>
                                </section>}
                                {profiles.length > 0 && <section className="space-y-3">
                                    {profiles.map((profile) => {
                                        const axisLabel = AXES.find((axis) => axis.id === profile.axis)?.label ?? profile.axis;
                                        return <article key={profile.id} className="rounded-lg border border-gray-200 px-3 py-3">
                                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                                <h3 className="text-sm font-semibold text-gray-900">Profil · {axisLabel}</h3>
                                                <span className={cn("text-xs", profile.status === "failed" || profile.parse_status === "invalid" ? "text-red-700" : profile.status === "completed" ? "text-emerald-700" : "text-gray-500")}>
                                                    {profile.status === "queued" ? "En attente" : profile.status === "running" ? "En cours" : profile.status === "failed" ? "Échec" : profile.parse_status === "invalid" ? "À vérifier" : "Terminé"}
                                                </span>
                                            </div>
                                            {profile.parse_status === "invalid" && <p className="mt-2 text-xs text-amber-700">La réponse brute est conservée, mais la structure ou les références de preuve ne sont pas valides.</p>}
                                            {profile.status === "failed" && <p className="mt-2 text-xs text-red-700">La synthèse n’a pas abouti. Le bouton permet de relancer ce profil sans refaire les extractions.</p>}
                                            {profile.parsed_result && <div className="mt-2 space-y-3">
                                                <p className="text-sm leading-relaxed text-gray-800">{profile.parsed_result.summary}</p>
                                                {profile.parsed_result.rules.map((rule) => <div key={rule.id} className="border-t border-gray-100 pt-2">
                                                    <p className="text-sm font-medium text-gray-800">{rule.instruction}</p>
                                                    <p className="mt-1 text-xs text-gray-500">Portée : {rule.scope} · Intensité : {rule.intensity} · Confiance : {rule.confidence}</p>
                                                    {rule.conditions.length > 0 && <p className="mt-1 text-xs text-gray-600">Conditions : {rule.conditions.join(" · ")}</p>}
                                                    {rule.exceptions.length > 0 && <p className="mt-1 text-xs text-gray-600">Exceptions : {rule.exceptions.join(" · ")}</p>}
                                                    <ul className="mt-1 space-y-1">{rule.evidence_refs.map((ref) => {
                                                        const source = profileEvidence.get(ref);
                                                        return <li key={ref} className="border-l-2 border-gray-300 pl-2 text-xs text-gray-600">Preuve : {source ? `${source.documentName} — ${source.fact}` : "référence vérifiée"}</li>;
                                                    })}</ul>
                                                </div>)}
                                                {profile.parsed_result.contradictions.map((item, index) => <p key={`${profile.id}-contradiction-${index}`} className="border-t border-amber-200 pt-2 text-sm text-amber-900">Tension à conserver : {item.description}</p>)}
                                                {profile.parsed_result.limitations.length > 0 && <p className="text-xs text-gray-500">Limites : {profile.parsed_result.limitations.join(" · ")}</p>}
                                            </div>}
                                            {profile.raw_result && <details className="group mt-2">
                                                <summary className="cursor-pointer text-xs text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2">Réponse brute du profil</summary>
                                                <div className="mt-2 whitespace-pre-wrap rounded-lg bg-app-surface-active/60 px-3 py-2 text-sm leading-relaxed text-gray-800">{profile.raw_result}</div>
                                            </details>}
                                        </article>;
                                    })}
                                </section>}
                                {run.results.length === 0 ? (
                                    <p className="py-4 text-sm text-gray-500">Aucun résultat n’a été enregistré pour cette extraction. Tu peux en lancer une nouvelle.</p>
                                ) : <div className="divide-y divide-gray-200">
                                    {run.results.map((result) => (
                                        <article key={result.id} className="py-3">
                                            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                                                <div className="min-w-0">
                                                    <h3 className="text-sm font-medium text-gray-800">{result.axis_label}{result.axis === "vanilla" && result.repetition > 1 ? ` · répétition ${result.repetition}` : ""}</h3>
                                                    <p className="break-words text-xs text-gray-500">{result.document_name}</p>
                                                </div>
                                                <span className={cn("text-xs", result.status === "failed" ? "text-red-600" : result.status === "completed" ? "text-emerald-700" : "text-gray-500")}>
                                                    {result.status === "queued" ? "En attente" : result.status === "running" ? "En cours" : result.status === "failed" ? "Échec" : "Terminé"}
                                                </span>
                                            </div>
                                            {result.status === "failed" && <p className="mt-1 text-xs text-red-700">{result.error_code === "phonemizer_unavailable" ? "Phonemizer ou eSpeak-NG n’est pas installé/configuré." : result.error_code === "source_text_unavailable" ? "Le texte source n’est plus accessible ou prêt." : result.error_code === "source_hash_mismatch" ? "Le texte source ne correspond plus à l’empreinte enregistrée; analyse arrêtée." : "L’appel a échoué après les tentatives automatiques."}</p>}
                                            {result.status === "completed" && <p className="mt-1 text-xs text-gray-500">{[durationLabel(result.duration_ms), result.input_tokens != null || result.output_tokens != null ? `${result.input_tokens ?? "?"} → ${result.output_tokens ?? "?"} tokens` : null, "coût non fourni par le fournisseur"].filter(Boolean).join(" · ")}</p>}
                                            {result.status === "completed" && result.phonetic_status === "unavailable" && <p className="mt-1 text-xs text-amber-700">Analyse réalisée sans données phonétiques locales.</p>}
                                            {result.parse_status === "invalid" && <p className="mt-2 text-xs text-amber-700">La réponse est conservée, mais son format ou ses citations n’ont pas pu être validés. Elle ne sera pas utilisée pour construire un profil.</p>}
                                            {result.parsed_result && <div className="mt-3 space-y-3 rounded-lg bg-app-surface-active/40 px-3 py-3">
                                                <p className="text-sm leading-relaxed text-gray-800">{result.parsed_result.summary}</p>
                                                {result.parsed_result.observations.map((observation) => (
                                                    <div key={observation.observation_id} className="border-t border-gray-200/80 pt-2">
                                                        <p className="text-sm font-medium text-gray-800">{observation.fact}</p>
                                                        {observation.dimension && <p className="mt-1 text-xs text-gray-500">Dimension {observation.dimension}</p>}
                                                        {observation.plausible_effect && <p className="mt-1 text-sm leading-relaxed text-gray-700">Effet possible : {observation.plausible_effect}</p>}
                                                        <ul className="mt-2 space-y-1">
                                                            {observation.exact_excerpts.map((evidence, index) => <li key={`${observation.observation_id}-${index}`} className="border-l-2 border-gray-300 pl-2 text-sm italic text-gray-700">« {evidence.quote} »</li>)}
                                                        </ul>
                                                        {observation.conditions.length > 0 && <p className="mt-2 text-xs text-gray-600">Conditions : {observation.conditions.join(" · ")}</p>}
                                                        {observation.counterexamples.length > 0 && <p className="mt-1 text-xs text-gray-600">Contre-exemples : {observation.counterexamples.join(" · ")}</p>}
                                                        <p className="mt-1 text-xs text-gray-500">{confidenceLabel(observation.confidence)}</p>
                                                        {observation.limitations.length > 0 && <p className="mt-1 text-xs text-gray-500">Limites : {observation.limitations.join(" · ")}</p>}
                                                    </div>
                                                ))}
                                                {result.parsed_result.limitations.length > 0 && <p className="text-xs text-gray-500">Limites générales : {result.parsed_result.limitations.join(" · ")}</p>}
                                            </div>}
                                            {result.raw_result && <details className="group mt-2">
                                                <summary className="cursor-pointer text-xs text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2">{result.parsed_result ? "Réponse brute" : "Lire l’analyse brute"}</summary>
                                                <div className="mt-2 whitespace-pre-wrap rounded-lg bg-app-surface-active/60 px-3 py-2 text-sm leading-relaxed text-gray-800">{result.raw_result}</div>
                                            </details>}
                                        </article>
                                    ))}
                                </div>}
                            </>
                        ) : (
                            <div className="space-y-2">
                                <p className="text-sm text-gray-500">Initialisation de l’extraction…</p>
                                {pollError && <p role="status" className="text-xs text-amber-700">Impossible d’actualiser pour le moment. Nouvelle tentative automatique en cours.</p>}
                            </div>
                        )}
                    </section>
                )}
            </div>
        </Modal>
    );
}
