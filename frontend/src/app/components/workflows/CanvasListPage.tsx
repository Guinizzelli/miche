"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Plus, Sparkles, Upload } from "lucide-react";
import { createCanvasWorkflow, listCanvasWorkflows } from "@/app/lib/mikeApi";
import type { MikeWorkflow } from "@/app/components/shared/types";
import { ImportCanvasBlueprintModal } from "./ImportCanvasBlueprintModal";

export function CanvasListPage() {
    const router = useRouter();
    const [workflows, setWorkflows] = useState<MikeWorkflow[]>([]);
    const [loading, setLoading] = useState(true);
    const [creating, setCreating] = useState(false);
    const [importOpen, setImportOpen] = useState(false);

    async function refresh() {
        setLoading(true);
        try {
            setWorkflows(await listCanvasWorkflows());
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => { void refresh(); }, []);

    async function createCanvas() {
        setCreating(true);
        try {
            const canvas = await createCanvasWorkflow({
                title: "Nouveau Canvas",
                flow_config: { version: 1, steps: [] },
            });
            router.push(`/canvas/${encodeURIComponent(canvas.id)}`);
        } finally {
            setCreating(false);
        }
    }

    return (
        <main className="mx-auto w-full max-w-6xl px-6 py-8">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-gray-200 pb-5 dark:border-neutral-800">
                <div>
                    <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-neutral-400">Mike</p>
                    <h1 className="mt-1 font-serif text-3xl text-gray-950 dark:text-white">Canvas</h1>
                    <p className="mt-1 text-sm text-gray-600 dark:text-neutral-400">Workflows visuels exécutés par Pipelex.</p>
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setImportOpen(true)} className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm text-gray-700 hover:bg-gray-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-900">
                        <Upload className="h-4 w-4" /> Importer
                    </button>
                    <button type="button" onClick={() => void createCanvas()} disabled={creating} className="inline-flex h-9 items-center gap-2 rounded-md bg-gray-950 px-3 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60 dark:bg-white dark:text-black dark:hover:bg-neutral-200">
                        {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Nouveau Canvas
                    </button>
                </div>
            </div>

            <section className="mt-6">
                {loading ? (
                    <div className="flex items-center gap-2 py-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</div>
                ) : workflows.length ? (
                    <div className="divide-y divide-gray-200 border-y border-gray-200 dark:divide-neutral-800 dark:border-neutral-800">
                        {workflows.map((workflow) => (
                            <button key={workflow.id} type="button" onClick={() => router.push(`/canvas/${encodeURIComponent(workflow.id)}`)} className="group flex w-full items-center justify-between gap-4 py-4 text-left hover:bg-gray-50 dark:hover:bg-neutral-900/60">
                                <span className="flex min-w-0 items-center gap-3">
                                    <Sparkles className="h-4 w-4 shrink-0 text-emerald-600" />
                                    <span className="min-w-0">
                                        <span className="block truncate text-sm font-medium text-gray-900 dark:text-neutral-100">{workflow.title}</span>
                                        <span className="mt-0.5 block text-xs text-gray-500 dark:text-neutral-400">Mis à jour {new Date(workflow.created_at).toLocaleDateString()}</span>
                                    </span>
                                </span>
                                <ArrowRight className="h-4 w-4 shrink-0 text-gray-400 transition-transform group-hover:translate-x-0.5" />
                            </button>
                        ))}
                    </div>
                ) : (
                    <div className="border-y border-gray-200 py-12 text-center dark:border-neutral-800">
                        <Sparkles className="mx-auto h-5 w-5 text-gray-400" />
                        <p className="mt-3 text-sm font-medium text-gray-800 dark:text-neutral-200">Aucun Canvas pour le moment</p>
                        <p className="mt-1 text-sm text-gray-500 dark:text-neutral-400">Crée un workflow visuel ou importe un blueprint.</p>
                    </div>
                )}
            </section>
            <ImportCanvasBlueprintModal open={importOpen} onClose={() => setImportOpen(false)} onCreated={(workflow) => router.push(`/canvas/${encodeURIComponent(workflow.id)}`)} />
        </main>
    );
}
