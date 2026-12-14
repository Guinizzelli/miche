"use client";

import { use } from "react";
import { ProjectNotesView } from "@/app/components/projects/ProjectNotesView";
import { useProjectWorkspace } from "@/app/components/projects/ProjectWorkspace";

export default function ProjectNotesPage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = use(params);
    const { project, search, canDo } = useProjectWorkspace();
    return (
        <ProjectNotesView
            projectId={id}
            projectName={project?.name ?? "Project"}
            documents={project?.documents ?? []}
            search={search}
            canEdit={canDo("content.edit")}
        />
    );
}
