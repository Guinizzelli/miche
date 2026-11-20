"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Loader2, Play, Save } from "lucide-react";
import type { FlowConfig, MikeWorkflow } from "@/app/components/shared/types";
import { FlowEditor } from "@/app/components/workflows/FlowEditor";
import { FlowRunWizard } from "@/app/components/workflows/FlowRunWizard";
import { FlowRunsPanel } from "@/app/components/workflows/FlowRunsPanel";
import { getCanvasWorkflow, updateCanvasWorkflow } from "@/app/lib/mikeApi";

const EMPTY_FLOW: FlowConfig = { version: 1, steps: [] };

export default function CanvasDetailPage() {
    const params = useParams<{ id: string }>();
    const workflowId = params.id;
    const [workflow, setWorkflow] = useState<MikeWorkflow | null>(null);
    const [flow, setFlow] = useState<FlowConfig>(EMPTY_FLOW);
    const [title, setTitle] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty">("saved");
    const [runOpen, setRunOpen] = useState(false);
    const [runRefresh, setRunRefresh] = useState(0);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const hydratedRef = useRef(false);
    const latestRef = useRef({ title, flow });
    latestRef.current = { title, flow };

    useEffect(() => {
        let active = true;
        setLoading(true);
        getCanvasWorkflow(workflowId)
            .then((result) => {
                if (!active) return;
                setWorkflow(result);
                setTitle(result.title);
                setFlow(result.flow_config ?? EMPTY_FLOW);
                hydratedRef.current = true;
                setSaveState("saved");
            })
            .catch((cause) => {
                if (active) setError(cause instanceof Error ? cause.message : "Impossible de charger ce Canvas.");
            })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [workflowId]);

    const save = useCallback(async () => {
        if (!workflowId) return;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        setSaving(true);
        setSaveState("saving");
        setError("");
        try {
            const current = latestRef.current;
            await updateCanvasWorkflow(workflowId, { title: current.title.trim() || "Nouveau Canvas", flow_config: current.flow });
            setSaveState("saved");
        } catch (cause) {
            setSaveState("dirty");
            setError(cause instanceof Error ? cause.message : "La sauvegarde a échoué.");
        } finally {
            setSaving(false);
        }
    }, [workflowId]);

    useEffect(() => {
        if (!workflow || loading || !hydratedRef.current) return;
        setSaveState("dirty");
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => { void save(); }, 700);
        return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
    }, [title, flow, workflow, loading, save]);

    if (loading) return <div className="flex min-h-screen items-center justify-center text-sm text-gray-500"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Chargement du Canvas…</div>;
    if (!workflow) return <main className="mx-auto max-w-3xl px-6 py-12"><p className="text-sm text-red-600">{error || "Canvas introuvable ou accès refusé."}</p><Link className="mt-4 inline-flex items-center gap-2 text-sm text-gray-600 hover:text-gray-950" href="/canvas"><ArrowLeft className="h-4 w-4" />Retour aux Canvas</Link></main>;
    const canEdit = workflow.allow_edit !== false;

    return (
        <main className="flex h-[calc(100dvh-3.5rem)] min-h-[620px] flex-col overflow-hidden bg-white dark:bg-neutral-950">
            <header className="flex shrink-0 items-center gap-3 border-b border-gray-200 px-5 py-3 dark:border-neutral-800">
                <Link href="/canvas" aria-label="Retour aux Canvas" className="rounded-md p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-neutral-900"><ArrowLeft className="h-4 w-4" /></Link>
                <input aria-label="Nom du Canvas" value={title} disabled={!canEdit} onChange={(event) => setTitle(event.target.value)} className="min-w-0 flex-1 border-0 bg-transparent font-serif text-xl text-gray-950 outline-none focus:ring-0 disabled:opacity-70 dark:text-white" />
                <span className="hidden items-center gap-1.5 text-xs text-gray-500 sm:flex">{saving || saveState === "saving" ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Sauvegarde…</> : saveState === "saved" ? <><Save className="h-3.5 w-3.5" />Enregistré</> : "Modifications non enregistrées"}</span>
                {canEdit && <button type="button" onClick={() => void save()} disabled={saving} className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-900"><Save className="h-4 w-4" /><span className="hidden sm:inline">Enregistrer</span></button>}
                <button type="button" onClick={() => setRunOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-md bg-gray-950 px-3 text-sm font-medium text-white hover:bg-gray-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"><Play className="h-4 w-4" />Exécuter</button>
            </header>
            {error && <div role="alert" className="shrink-0 border-b border-red-200 bg-red-50 px-5 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">{error}</div>}
            <div className="min-h-0 flex-1"><FlowEditor workflowId={workflowId} value={flow} onChange={setFlow} readOnly={!canEdit} /></div>
            <section className="max-h-[30vh] shrink-0 overflow-auto border-t border-gray-200 bg-gray-50/70 dark:border-neutral-800 dark:bg-neutral-950"><FlowRunsPanel workflowId={workflowId} refreshToken={runRefresh} /></section>
            <FlowRunWizard open={runOpen} onClose={() => setRunOpen(false)} workflowId={workflowId} flow={flow} onRunSaved={() => setRunRefresh((value) => value + 1)} />
        </main>
    );
}
