"use client";

import { useEffect, useState } from "react";
import type { WorkflowRun } from "@/app/components/shared/types";
import { convertWorkflowHtmlToPdf, downloadGeneratedFile, listWorkflowRuns } from "@/app/lib/mikeApi";

function formatDate(iso: string) {
    try {
        return new Date(iso).toLocaleString();
    } catch {
        return iso;
    }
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

function safeFilename(value: string, fallback: string) {
    const cleaned = value
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[\\/:*?"<>|]+/g, " ")
        .replace(/\s+/g, "-")
        .replace(/^-+|-+$/g, "")
        .toLowerCase();
    return cleaned || fallback;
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
    const [pdfConverting, setPdfConverting] = useState(false);
    const [htmlPreview, setHtmlPreview] = useState<{ filename?: string; html: string } | null>(null);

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

    function downloadRunHtml(html: { filename?: unknown; html?: unknown }) {
        if (typeof html.html !== "string") return;
        downloadTextFile(
            typeof html.filename === "string" ? html.filename : "workflow-result.html",
            html.html,
            "text/html;charset=utf-8",
        );
    }

    async function convertRunHtmlToPdf(html: { filename?: unknown; html?: unknown }) {
        if (typeof html.html !== "string" || pdfConverting) return;
        setDownloadError("");
        setPdfConverting(true);
        try {
            const result = await convertWorkflowHtmlToPdf({
                html: html.html,
                filename: typeof html.filename === "string" ? html.filename : "workflow-result.html",
            });
            downloadBase64File(result.filename, result.base64, result.mime_type || "application/pdf");
        } catch (error) {
            setDownloadError(error instanceof Error ? error.message : "Conversion PDF impossible.");
        } finally {
            setPdfConverting(false);
        }
    }

    function downloadRunLogs(run: WorkflowRun) {
        const filename = `canvas-run-${safeFilename(run.id, "run")}-logs.json`;
        downloadTextFile(filename, JSON.stringify(run, null, 2), "application/json;charset=utf-8");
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
                                <button
                                    type="button"
                                    onClick={() => downloadRunLogs(selected)}
                                    className="mt-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                >
                                    Telecharger logs
                                </button>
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
                                {typeof selected.outputs?.html === "object" &&
                                    selected.outputs.html !== null &&
                                    typeof (selected.outputs.html as { html?: unknown }).html === "string" && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const html = selected.outputs?.html as { filename?: unknown; html?: unknown };
                                                    setHtmlPreview({
                                                        filename: typeof html.filename === "string" ? html.filename : "rendu.html",
                                                        html: String(html.html ?? ""),
                                                    });
                                                }}
                                                className="mb-2 ml-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                            >
                                                Ouvrir preview HTML
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => downloadRunHtml(selected.outputs?.html as { filename?: unknown; html?: unknown })}
                                                className="mb-2 ml-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                            >
                                                Telecharger HTML
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => void convertRunHtmlToPdf(selected.outputs?.html as { filename?: unknown; html?: unknown })}
                                                disabled={pdfConverting}
                                                className="mb-2 ml-2 inline-flex rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                                            >
                                                {pdfConverting ? "Conversion..." : "Convertir PDF"}
                                            </button>
                                        </>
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
            {htmlPreview && (
                <div className="fixed inset-0 z-[160] flex items-center justify-center bg-black/50 p-4">
                    <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
                        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
                            <div>
                                <p className="text-sm font-medium text-gray-800">HTML genere</p>
                                <p className="text-xs text-gray-400">{htmlPreview.filename}</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setHtmlPreview(null)}
                                className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
                            >
                                Fermer
                            </button>
                        </div>
                        <iframe
                            title="Preview HTML genere"
                            className="min-h-0 flex-1 bg-white"
                            sandbox=""
                            srcDoc={htmlPreview.html}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
