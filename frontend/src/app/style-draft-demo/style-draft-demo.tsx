"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { styleDraftDemoApi } from "@/app/components/projects/styleDraftDemoApi";

const ProjectStyleDraftModal = dynamic(
    () => import("@/app/components/projects/ProjectStyleDraftModal").then((module) => module.ProjectStyleDraftModal),
    { ssr: false, loading: () => <p className="sr-only" role="status">Chargement de la démonstration…</p> },
);

const SAMPLE_TEXT = "Dans le cadre de la négociation, les parties doivent d’abord préciser le périmètre des prestations et les délais applicables. Cette clarification permet d’éviter qu’une obligation générale soit interprétée comme un engagement de résultat. En pratique, chaque modification importante devrait être confirmée par écrit, avec une date d’effet et un responsable identifié.\n\nLa partie qui reçoit les informations s’engage à les protéger pendant la durée prévue au contrat. Cette obligation ne couvre toutefois pas les éléments déjà publics ou obtenus indépendamment. Les exceptions doivent rester vérifiables afin que chaque partie puisse démontrer le respect de ses engagements.";

export function StyleDraftDemo() {
    const [open, setOpen] = useState(true);

    return <main className="min-h-screen bg-gray-50 px-5 py-10 text-gray-900">
        <section className="mx-auto max-w-3xl space-y-5">
            <div className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold uppercase text-amber-900">
                Démonstration locale · contenu fictif
            </div>
            <h1 className="font-serif text-3xl">Révision stylistique V1</h1>
            <p className="max-w-2xl text-sm leading-6 text-gray-700">
                Cet écran exerce le vrai composant de révision, mais simule les réponses : aucun modèle, corpus, compte ou backend n’est utilisé. Ne réutilise pas les variantes comme résultat d’analyse.
            </p>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800"
            >
                Ouvrir la démonstration
            </button>
        </section>
        <ProjectStyleDraftModal
            open={open}
            onClose={() => setOpen(false)}
            projectId="local-style-demo"
            api={styleDraftDemoApi}
            initialMode="draft"
            initialInput={SAMPLE_TEXT}
        />
    </main>;
}
