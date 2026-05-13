"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, FileText, Save } from "lucide-react";
import {
    generateAutomationContract,
    listAutomations,
    reanalyzeAutomation,
    updateAutomation,
} from "@/app/lib/mikeApi";
import { supabase } from "@/lib/supabase";
import type {
    AutomationConfig,
    AutomationFieldType,
    AutomationGenerateResult,
    AutomationVariable,
    MikeWorkflow,
} from "@/app/components/shared/types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001";

function configOf(workflow: MikeWorkflow | null): AutomationConfig | null {
    const config = workflow?.flow_config as AutomationConfig | null | undefined;
    return config?.template_storage_path ? config : null;
}

function inputType(type: AutomationFieldType) {
    if (type === "date") return "date";
    if (type === "number" || type === "currency") return "number";
    return "text";
}

function ChoiceEditor({
    choices,
    onAdd,
    onRemove,
}: {
    choices: string[];
    onAdd: (choice: string) => void;
    onRemove: (choiceIndex: number) => void;
}) {
    const [draft, setDraft] = useState("");

    function commitChoice() {
        onAdd(draft);
        setDraft("");
    }

    return (
        <div>
            <label className="text-xs font-medium text-gray-500">Choix</label>
            <div className="mt-1 rounded-lg border border-gray-200 bg-white p-2 dark:border-white/10 dark:bg-[#1b1b1a]">
                {choices.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1.5">
                        {choices.map((choice, choiceIndex) => (
                            <span
                                key={`${choice}-${choiceIndex}`}
                                className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-1 text-xs text-gray-700 dark:bg-white/10 dark:text-neutral-200"
                            >
                                {choice}
                                <button
                                    type="button"
                                    onClick={() => onRemove(choiceIndex)}
                                    className="text-gray-400 hover:text-red-500"
                                    aria-label={`Supprimer ${choice}`}
                                >
                                    ×
                                </button>
                            </span>
                        ))}
                    </div>
                )}
                <div className="flex gap-2">
                    <input
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                event.preventDefault();
                                commitChoice();
                            }
                        }}
                        placeholder="Ajouter une option, même avec virgule"
                        className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                    />
                    <button
                        type="button"
                        disabled={!draft.trim()}
                        onClick={commitChoice}
                        className="rounded-md bg-gray-900 px-2 py-1 text-xs font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-950"
                    >
                        Ajouter
                    </button>
                </div>
            </div>
        </div>
    );
}

export function AutomationDetail({ automationId }: { automationId: string }) {
    const router = useRouter();
    const [automation, setAutomation] = useState<MikeWorkflow | null>(null);
    const [variables, setVariables] = useState<AutomationVariable[]>([]);
    const [values, setValues] = useState<Record<string, string>>({});
    const [filename, setFilename] = useState("contrat-genere.docx");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [reanalyzing, setReanalyzing] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [result, setResult] = useState<AutomationGenerateResult | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        listAutomations()
            .then((items) => {
                const found = items.find((item) => item.id === automationId) ?? null;
                setAutomation(found);
                setVariables(configOf(found)?.variables ?? []);
            })
            .finally(() => setLoading(false));
    }, [automationId]);

    const config = useMemo(() => configOf(automation), [automation]);

    function updateVariable(index: number, patch: Partial<AutomationVariable>) {
        setVariables((prev) =>
            prev.map((item, i) => (i === index ? { ...item, ...patch } : item)),
        );
    }

    function addChoice(index: number, choice: string) {
        const cleaned = choice.trim();
        if (!cleaned) return;
        setVariables((prev) =>
            prev.map((item, i) =>
                i === index
                    ? { ...item, choices: [...(item.choices ?? []), cleaned] }
                    : item,
            ),
        );
    }

    function removeChoice(index: number, choiceIndex: number) {
        setVariables((prev) =>
            prev.map((item, i) =>
                i === index
                    ? {
                        ...item,
                        choices: (item.choices ?? []).filter((_, currentIndex) => currentIndex !== choiceIndex),
                    }
                    : item,
            ),
        );
    }

    async function saveVariables() {
        setSaving(true);
        setError(null);
        try {
            const updated = await updateAutomation(automationId, { variables });
            setAutomation(updated);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Sauvegarde impossible.");
        } finally {
            setSaving(false);
        }
    }

    async function reanalyzeTemplate() {
        setReanalyzing(true);
        setError(null);
        try {
            const updated = await reanalyzeAutomation(automationId);
            setAutomation(updated);
            setVariables(configOf(updated)?.variables ?? []);
            setValues({});
        } catch (err) {
            setError(err instanceof Error ? err.message : "Réanalyse impossible.");
        } finally {
            setReanalyzing(false);
        }
    }

    async function generate() {
        setGenerating(true);
        setError(null);
        setResult(null);
        try {
            const generated = await generateAutomationContract(automationId, {
                filename,
                values,
            });
            setResult(generated);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Génération impossible.");
        } finally {
            setGenerating(false);
        }
    }

    async function downloadGenerated() {
        if (!result?.download_url || !result.download_url.startsWith("/")) return;
        setDownloading(true);
        setError(null);
        try {
            const {
                data: { session },
            } = await supabase.auth.getSession();
            const response = await fetch(`${API_BASE}${result.download_url}`, {
                headers: session?.access_token
                    ? { Authorization: `Bearer ${session.access_token}` }
                    : {},
            });
            if (!response.ok) throw new Error(await response.text());
            const blob = await response.blob();
            const blobUrl = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = blobUrl;
            anchor.download = result.filename;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Téléchargement impossible.");
        } finally {
            setDownloading(false);
        }
    }

    if (loading) {
        return (
            <main className="h-full overflow-y-auto bg-white p-8 dark:bg-[#1b1b1a]">
                <p className="text-sm text-gray-500">Chargement...</p>
            </main>
        );
    }

    if (!automation || !config) {
        return (
            <main className="h-full overflow-y-auto bg-white p-8 dark:bg-[#1b1b1a]">
                <button onClick={() => router.push("/automations")} className="text-sm text-gray-500">
                    Retour
                </button>
                <p className="mt-6 text-gray-700 dark:text-neutral-300">Automatisation introuvable.</p>
            </main>
        );
    }

    return (
        <main className="h-full overflow-y-auto bg-white px-8 py-8 text-gray-900 dark:bg-[#1b1b1a] dark:text-neutral-100">
            <div className="mx-auto max-w-6xl space-y-6">
                <button
                    onClick={() => router.push("/automations")}
                    className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 dark:text-neutral-400 dark:hover:text-white"
                >
                    <ArrowLeft className="h-4 w-4" />
                    Automatisation
                </button>

                <header className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                    <div>
                        <p className="text-sm text-gray-500 dark:text-neutral-400">Template</p>
                        <h1 className="mt-1 font-serif text-4xl">{automation.title}</h1>
                        <p className="mt-2 flex items-center gap-2 text-sm text-gray-500 dark:text-neutral-400">
                            <FileText className="h-4 w-4" />
                            {config.template_filename}
                        </p>
                    </div>
                </header>

                {error && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 dark:border-red-500/20 dark:bg-red-500/10">
                        {error}
                    </div>
                )}

                <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
                    <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-[#20201f]">
                        <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                            <div>
                                <h2 className="text-lg font-semibold">Variables détectées</h2>
                                <p className="text-sm text-gray-500 dark:text-neutral-400">
                                    Ajuste le type et les choix avant de générer.
                                </p>
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={reanalyzeTemplate}
                                    disabled={reanalyzing}
                                    className="inline-flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2 text-sm font-medium disabled:opacity-50 dark:border-white/10"
                                >
                                    {reanalyzing ? "Analyse..." : "Réanalyser"}
                                </button>
                                <button
                                    onClick={saveVariables}
                                    disabled={saving}
                                    className="inline-flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2 text-sm font-medium disabled:opacity-50 dark:border-white/10"
                                >
                                    <Save className="h-4 w-4" />
                                    {saving ? "Sauvegarde..." : "Sauver"}
                                </button>
                            </div>
                        </div>

                        <div className="space-y-3">
                            {variables.map((variable, index) => (
                                <div
                                    key={variable.name}
                                    className="grid gap-3 rounded-xl border border-gray-100 bg-gray-50/70 p-3 dark:border-white/10 dark:bg-white/[0.03] md:grid-cols-[1fr_150px_1fr]"
                                >
                                    <div>
                                        <label className="text-xs font-medium text-gray-500">Nom</label>
                                        <input
                                            value={variable.name}
                                            disabled
                                            className="mt-1 h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#1b1b1a]"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs font-medium text-gray-500">Type</label>
                                        <select
                                            value={variable.type}
                                            onChange={(event) =>
                                                updateVariable(index, {
                                                    type: event.target.value as AutomationFieldType,
                                                    choices: event.target.value === "choice" ? variable.choices : [],
                                                })
                                            }
                                            className="mt-1 h-10 w-full rounded-lg border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#1b1b1a]"
                                        >
                                            <option value="text">Texte</option>
                                            <option value="choice">Choix</option>
                                            <option value="date">Date</option>
                                            <option value="number">Nombre</option>
                                            <option value="currency">Montant</option>
                                            <option value="boolean">Oui / Non</option>
                                        </select>
                                    </div>
                                    {variable.type === "choice" ? (
                                        <ChoiceEditor
                                            choices={variable.choices ?? []}
                                            onAdd={(choice) => addChoice(index, choice)}
                                            onRemove={(choiceIndex) => removeChoice(index, choiceIndex)}
                                        />
                                    ) : (
                                        <div className="hidden md:block" />
                                    )}
                                </div>
                            ))}
                        </div>
                    </section>

                    <section className="rounded-2xl border border-gray-200 bg-gray-50/70 p-5 shadow-sm dark:border-white/10 dark:bg-white/[0.03]">
                        <h2 className="text-lg font-semibold">Générer un contrat</h2>
                        <p className="mt-1 text-sm text-gray-500 dark:text-neutral-400">
                            Remplis le formulaire, Michelle applique les champs et conditions du template.
                        </p>

                        <label className="mt-5 block space-y-2">
                            <span className="text-sm font-medium">Nom du fichier</span>
                            <input
                                value={filename}
                                onChange={(event) => setFilename(event.target.value)}
                                className="h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#20201f]"
                            />
                        </label>

                        <div className="mt-5 space-y-3">
                            {variables.map((variable) => (
                                <label key={variable.name} className="block space-y-2">
                                    <span className="text-sm font-medium">{variable.name}</span>
                                    {variable.type === "choice" ? (
                                        <select
                                            value={values[variable.name] ?? ""}
                                            onChange={(event) =>
                                                setValues((prev) => ({
                                                    ...prev,
                                                    [variable.name]: event.target.value,
                                                }))
                                            }
                                            className="h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#20201f]"
                                        >
                                            <option value="">Choisir...</option>
                                            {(variable.choices ?? []).map((choice) => (
                                                <option key={choice} value={choice}>
                                                    {choice}
                                                </option>
                                            ))}
                                        </select>
                                    ) : variable.type === "boolean" ? (
                                        <select
                                            value={values[variable.name] ?? ""}
                                            onChange={(event) =>
                                                setValues((prev) => ({
                                                    ...prev,
                                                    [variable.name]: event.target.value,
                                                }))
                                            }
                                            className="h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#20201f]"
                                        >
                                            <option value="">Choisir...</option>
                                            <option value="true">Oui</option>
                                            <option value="false">Non</option>
                                        </select>
                                    ) : (
                                        <input
                                            type={inputType(variable.type)}
                                            value={values[variable.name] ?? ""}
                                            onChange={(event) =>
                                                setValues((prev) => ({
                                                    ...prev,
                                                    [variable.name]: event.target.value,
                                                }))
                                            }
                                            className="h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm dark:border-white/10 dark:bg-[#20201f]"
                                        />
                                    )}
                                </label>
                            ))}
                        </div>

                        <button
                            onClick={generate}
                            disabled={generating}
                            className="mt-6 flex h-11 w-full items-center justify-center rounded-xl bg-gray-900 text-sm font-semibold text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-950"
                        >
                            {generating ? "Génération..." : "Générer le DOCX"}
                        </button>

                        {result && (
                            <button
                                type="button"
                                onClick={downloadGenerated}
                                disabled={downloading}
                                className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-semibold text-gray-900 dark:border-white/10 dark:bg-[#20201f] dark:text-white"
                            >
                                <Download className="h-4 w-4" />
                                {downloading ? "Téléchargement..." : `Télécharger ${result.filename}`}
                            </button>
                        )}
                    </section>
                </div>
            </div>
        </main>
    );
}
