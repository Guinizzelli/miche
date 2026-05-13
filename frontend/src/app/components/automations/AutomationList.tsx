"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, FileText, Plus, Trash2, Upload } from "lucide-react";
import {
    createAutomation,
    deleteAutomation,
    listAutomations,
} from "@/app/lib/mikeApi";
import type { AutomationConfig, MikeWorkflow } from "@/app/components/shared/types";

function automationConfig(workflow: MikeWorkflow): AutomationConfig | null {
    const config = workflow.flow_config as AutomationConfig | null | undefined;
    return config?.template_storage_path ? config : null;
}

export function AutomationList() {
    const router = useRouter();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [automations, setAutomations] = useState<MikeWorkflow[]>([]);
    const [loading, setLoading] = useState(true);
    const [creating, setCreating] = useState(false);
    const [title, setTitle] = useState("");
    const [file, setFile] = useState<File | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        listAutomations()
            .then(setAutomations)
            .catch(() => setAutomations([]))
            .finally(() => setLoading(false));
    }, []);

    async function handleCreate() {
        if (!file) {
            setError("Ajoute d'abord un template DOCX.");
            return;
        }
        setCreating(true);
        setError(null);
        try {
            const created = await createAutomation({
                title: title.trim() || file.name.replace(/\.[^.]+$/, ""),
                file,
            });
            setAutomations((prev) => [created, ...prev]);
            setTitle("");
            setFile(null);
            if (fileInputRef.current) fileInputRef.current.value = "";
            router.push(`/automations/${created.id}`);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Création impossible.");
        } finally {
            setCreating(false);
        }
    }

    async function handleDelete(id: string) {
        setAutomations((prev) => prev.filter((item) => item.id !== id));
        await deleteAutomation(id).catch(() => listAutomations().then(setAutomations));
    }

    return (
        <main className="h-full overflow-y-auto bg-white px-8 py-8 text-gray-900 dark:bg-[#1b1b1a] dark:text-neutral-100">
            <div className="mx-auto max-w-6xl space-y-8">
                <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                    <div>
                        <h1 className="font-serif text-4xl">Automatisation</h1>
                        <p className="mt-2 max-w-2xl text-sm text-gray-500 dark:text-neutral-400">
                            Upload un contrat template, vérifie les variables détectées, puis génère des contrats à partir d'un formulaire.
                        </p>
                    </div>
                </header>

                <section className="rounded-2xl border border-gray-200 bg-gray-50/70 p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.03]">
                    <div className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
                        <label className="space-y-2">
                            <span className="text-sm font-medium">Nom</span>
                            <input
                                value={title}
                                onChange={(event) => setTitle(event.target.value)}
                                placeholder="Ex: NDA France / UK"
                                className="h-11 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm outline-none focus:border-gray-400 dark:border-white/10 dark:bg-[#20201f]"
                            />
                        </label>
                        <label className="space-y-2">
                            <span className="text-sm font-medium">Template DOCX</span>
                            <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="flex h-11 w-full items-center justify-between rounded-xl border border-dashed border-gray-300 bg-white px-3 text-left text-sm text-gray-600 dark:border-white/15 dark:bg-[#20201f] dark:text-neutral-300"
                            >
                                <span className="truncate">{file?.name ?? "Choisir un fichier .docx"}</span>
                                <Upload className="h-4 w-4" />
                            </button>
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept=".docx"
                                className="hidden"
                                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                            />
                        </label>
                        <button
                            onClick={handleCreate}
                            disabled={creating}
                            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gray-900 px-5 text-sm font-semibold text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-950"
                        >
                            <Plus className="h-4 w-4" />
                            {creating ? "Analyse..." : "Créer"}
                        </button>
                    </div>
                    {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
                </section>

                <section>
                    <div className="mb-3 flex items-center justify-between">
                        <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-neutral-400">
                            Templates
                        </h2>
                    </div>
                    {loading ? (
                        <div className="rounded-2xl border border-gray-200 p-8 text-sm text-gray-500 dark:border-white/10">
                            Chargement...
                        </div>
                    ) : automations.length === 0 ? (
                        <div className="rounded-2xl border border-gray-200 p-8 text-center dark:border-white/10">
                            <Bot className="mx-auto mb-3 h-8 w-8 text-gray-400" />
                            <p className="font-medium">Aucune automatisation pour l'instant</p>
                            <p className="mt-1 text-sm text-gray-500">Commence par importer un template DOCX.</p>
                        </div>
                    ) : (
                        <div className="grid gap-3 md:grid-cols-2">
                            {automations.map((automation) => {
                                const config = automationConfig(automation);
                                return (
                                    <article
                                        key={automation.id}
                                        className="group rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-gray-300 dark:border-white/10 dark:bg-[#20201f] dark:hover:border-white/20"
                                    >
                                        <button
                                            onClick={() => router.push(`/automations/${automation.id}`)}
                                            className="block w-full text-left"
                                        >
                                            <div className="flex items-start gap-3">
                                                <div className="rounded-xl bg-blue-50 p-2 text-blue-600 dark:bg-blue-400/10 dark:text-blue-300">
                                                    <FileText className="h-5 w-5" />
                                                </div>
                                                <div className="min-w-0 flex-1">
                                                    <h3 className="truncate text-lg font-semibold">{automation.title}</h3>
                                                    <p className="mt-1 truncate text-sm text-gray-500 dark:text-neutral-400">
                                                        {config?.template_filename ?? "Template DOCX"}
                                                    </p>
                                                    <p className="mt-3 text-xs text-gray-500 dark:text-neutral-500">
                                                        {config?.variables?.length ?? 0} variable(s) détectée(s)
                                                    </p>
                                                </div>
                                            </div>
                                        </button>
                                        <div className="mt-4 flex justify-end">
                                            <button
                                                onClick={() => handleDelete(automation.id)}
                                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-red-500 opacity-70 hover:bg-red-50 hover:opacity-100 dark:hover:bg-red-500/10"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                                Supprimer
                                            </button>
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    )}
                </section>
            </div>
        </main>
    );
}
