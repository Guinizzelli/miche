"use client";

import { useEffect, useState } from "react";
import type { WorkflowRun } from "@/app/components/shared/types";
import { downloadGeneratedFile, listWorkflowRuns } from "@/app/lib/mikeApi";

function formatDate(iso: string) {
    try {
        return new Date(iso).toLocaleString();
    } catch {
        return iso;
    }
}

interface Props {
    workflowId: string;
    refreshToken?: number;
}

export function FlowRunsPanel({ workflowId, refreshToken }: Props) {
    const [loading, setLoading] = useState(true);
    const [runs, setRuns] = useState<WorkflowRun[]>([]);
    const [selected, setSelected] = useState<WorkflowRun | null>(null);
    const [showAll, setShowAll] = useState(false);
    const [downloadError, setDownloadError] = useState("");

    useEffect(() => {
        setLoading(true);
        listWorkflowRuns(workflowId)
            .then((rows) => {
                setRuns(rows);
                setSelected(rows[0] ?? null);
            })
            .catch(() => {
                setRuns([]);
                setSelected(null);
            })
            .finally(() => setLoading(false));
    }, [workflowId, refreshToken]);

    const visibleRuns = showAll ? runs : runs.slice(0, 4);

    async function downloadRunDocx(docx: { filename?: unknown; download_url?: unknown }) {
        if (typeof docx.download_url !== "string") return;
        setDownloadError("");
        try {
            const blob = await downloadGeneratedFile(docx.download_url);
            const blobUrl = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = blobUrl;
            anchor.download = typeof docx.filename === "string" ? docx.filename : "workflow-result.docx";
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        } catch (error) {
            setDownloadError(error instanceof Error ? error.message : "Telechargement impossible.");
        }
    }

    return (
        <div className="grid grid-cols-12 gap-4">
            <div className="col-span-5">
                <div className="flex items-center justify-between">
                    <p className="text-sm font-medium text-gray-700">Runs</p>
                    {runs.length > 4 && (
                        <button
                            type="button"
                            onClick={() => setShowAll((v) => !v)}
                            className="rounded-md border border-gray-200 px-2 py-1 text-[11px] text-gray-700 hover:bg-gray-50"
                        >
                            {showAll ? "Voir moins" : "Voir l'historique complet"}
                        </button>
                    )}
                </div>
                <div className="mt-2 rounded-xl border border-gray-200 overflow-hidden bg-white">
                    {loading ? (
                        <p className="p-4 text-sm text-gray-400">Loading…</p>
                    ) : runs.length === 0 ? (
                        <p className="p-4 text-sm text-gray-400">
                            No runs yet.
                        </p>
                    ) : (
                        visibleRuns.map((r) => (
                            <button
                                key={r.id}
                                type="button"
                                onClick={() => setSelected(r)}
                                className={`w-full text-left px-4 py-2.5 border-b border-gray-100 hover:bg-gray-50 ${
                                    selected?.id === r.id ? "bg-gray-50" : ""
                                }`}
                            >
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-medium text-gray-700">
                                        {r.status}
                                    </span>
                                    <span className="text-[11px] text-gray-400">
                                        {formatDate(r.created_at)}
                                    </span>
                                </div>
                                <p className="mt-1 text-xs text-gray-500 truncate">
                                    Model: {r.model}
                                </p>
                            </button>
                        ))
                    )}
                </div>
            </div>

            <div className="col-span-7">
                <p className="text-sm font-medium text-gray-700">Details</p>
                <div className="mt-2 rounded-xl border border-gray-200 bg-gray-50 p-4">
                    {!selected ? (
                        <p className="text-sm text-gray-400">
                            Select a run to see details.
                        </p>
                    ) : (
                        <div className="space-y-3">
                            <div>
                                <p className="text-xs font-medium text-gray-500">
                                    Status
                                </p>
                                <p className="text-sm text-gray-800">
                                    {selected.status}
                                </p>
                            </div>
                            <div>
                                <p className="text-xs font-medium text-gray-500">
                                    Output
                                </p>
                                {typeof selected.outputs?.docx === "object" &&
                                    selected.outputs.docx !== null &&
                                    typeof (selected.outputs.docx as { download_url?: unknown }).download_url === "string" && (
                                        <button
                                            type="button"
                                            onClick={() => void downloadRunDocx(selected.outputs.docx as { filename?: unknown; download_url?: unknown })}
                                            className="mb-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                        >
                                            Telecharger DOCX
                                        </button>
                                    )}
                                {downloadError && <p className="mb-2 text-xs text-red-600">{downloadError}</p>}
                                <pre className="whitespace-pre-wrap text-sm text-gray-800 font-sans rounded-md border border-gray-200 bg-white p-3">
                                    {String(
                                        selected.outputs?.final ??
                                            selected.outputs?.error ??
                                            "",
                                    ) || "(empty)"}
                                </pre>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
