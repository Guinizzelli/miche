"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { createCanvasWorkflow } from "@/app/lib/mikeApi";
import type { MikeWorkflow } from "@/app/components/shared/types";
import { compileCanvasBlueprint } from "./flowBlueprint";

const EXAMPLE_BLUEPRINT = `{
  "title": "Analyse NDA",
  "steps": [
    { "id": "docs", "type": "documents", "title": "Documents", "next": "choice" },
    {
      "id": "choice",
      "type": "selection",
      "title": "Type d'analyse",
      "prompt": "Quelle analyse lancer ?",
      "choices": ["risques", "resume"],
      "var": "analyse",
      "next": "route"
    },
    {
      "id": "route",
      "type": "switch",
      "title": "Routage",
      "var": "analyse",
      "cases": {
        "risques": "risk_prompt",
        "resume": "summary_prompt"
      }
    },
    {
      "id": "risk_prompt",
      "type": "prompt",
      "title": "Analyse risques",
      "prompt": "Analyse les risques principaux.\\n\\n{{documents}}",
      "output_var": "risques",
      "model": "gpt-6.1-sol",
      "next": "risk_response"
    },
    { "id": "risk_response", "type": "response", "title": "Resultat risques", "source_var": "risques" },
    {
      "id": "summary_prompt",
      "type": "prompt",
      "title": "Resume",
      "prompt": "Resume le document.\\n\\n{{documents}}",
      "output_var": "resume",
      "model": "gpt-6-luna",
      "next": "summary_response"
    },
    { "id": "summary_response", "type": "response", "title": "Resultat resume", "source_var": "resume" }
  ],
  "notes": [
    { "text": "GPT-5.5 pour le normal, GPT-5.4 Mini pour les taches courtes", "x": 240, "y": 140 }
  ]
}`;

interface Props {
    open: boolean;
    onClose: () => void;
    onCreated: (workflow: MikeWorkflow) => void;
}

export function ImportCanvasBlueprintModal({ open, onClose, onCreated }: Props) {
    const [value, setValue] = useState(EXAMPLE_BLUEPRINT);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);

    if (!open) return null;

    async function handleImport() {
        setError("");
        setLoading(true);
        try {
            const parsed = JSON.parse(value);
            const compiled = compileCanvasBlueprint(parsed);
            const workflow = await createCanvasWorkflow({
                title: compiled.title,
                flow_config: compiled.flow,
            });
            onCreated(workflow);
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Invalid blueprint.");
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/20 backdrop-blur-xs">
            <div className="flex h-[680px] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
                <div className="flex items-center justify-between border-b border-gray-100 px-5 py-4">
                    <div>
                        <p className="text-lg font-medium font-serif text-gray-900">
                            Importer un canvas
                        </p>
                        <p className="mt-0.5 text-xs text-gray-400">
                            Colle un JSON Blueprint genere par GPT, puis Michelle le compile en canvas.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 p-5">
                    <textarea
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        spellCheck={false}
                        className="h-full w-full resize-none rounded-xl border border-gray-200 bg-gray-50/50 p-3 font-mono text-xs leading-relaxed text-gray-800 outline-none focus:border-gray-400"
                    />
                </div>
                {error && (
                    <div className="mx-5 mb-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">
                        {error}
                    </div>
                )}
                <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-4">
                    <button type="button" onClick={onClose} className="rounded-md border px-3 py-2 text-sm">
                        Annuler
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleImport()}
                        disabled={loading || !value.trim()}
                        className="rounded-md bg-gray-900 px-3 py-2 text-sm text-white hover:bg-gray-800 disabled:opacity-50"
                    >
                        {loading ? "Import..." : "Creer le canvas"}
                    </button>
                </div>
            </div>
        </div>
    );
}
