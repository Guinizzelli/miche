"use client";

import { useEffect, useState } from "react";
import { getProject, listProjects, listStandaloneDocuments } from "@/app/lib/mikeApi";
import type { MikeDocument, MikeProject } from "./types";

const CACHE_TTL_MS = 30_000;

interface DirectoryCache {
    standaloneDocuments: MikeDocument[];
    projects: MikeProject[];
    fetchedAt: number;
}

let cache: DirectoryCache | null = null;

export function invalidateDirectoryCache() {
    cache = null;
}

export function useDirectoryData(enabled: boolean) {
    const [loading, setLoading] = useState(true);
    const [standaloneDocuments, setStandaloneDocuments] = useState<MikeDocument[]>([]);
    const [projects, setProjects] = useState<MikeProject[]>([]);

    useEffect(() => {
        if (!enabled) return;

        const now = Date.now();
        if (cache && now - cache.fetchedAt < CACHE_TTL_MS) {
            setStandaloneDocuments(cache.standaloneDocuments);
            setProjects(cache.projects);
            setLoading(false);
            return;
        }

        setLoading(true);

        // Fetch projects and documents independently so a failure in one
        // doesn't hide the other (important for the Flow run wizard, which
        // only needs projects).
        const projectsPromise = listProjects()
            .then((ps) => Promise.all(ps.map((p) => getProject(p.id))))
            .then((fullProjects) => {
                setProjects(fullProjects);
                return fullProjects;
            })
            .catch(() => {
                setProjects([]);
                return [] as MikeProject[];
            });

        const standalonePromise = listStandaloneDocuments()
            .then((ds) =>
                [...ds].sort((a, b) =>
                    (b.created_at ?? "").localeCompare(a.created_at ?? ""),
                ),
            )
            .then((sorted) => {
                setStandaloneDocuments(sorted);
                return sorted;
            })
            .catch(() => {
                setStandaloneDocuments([]);
                return [] as MikeDocument[];
            });

        Promise.all([projectsPromise, standalonePromise])
            .then(([fullProjects, sortedStandalone]) => {
                cache = {
                    standaloneDocuments: sortedStandalone,
                    projects: fullProjects,
                    fetchedAt: Date.now(),
                };
            })
            .finally(() => setLoading(false));
    }, [enabled]);

    return { loading, standaloneDocuments, projects };
}
