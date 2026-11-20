import type { FlowStep } from "@/app/components/shared/types";

export type FlowGraphNode = {
    id: string;
    step: FlowStep;
    x: number;
    y: number;
    orphan?: boolean;
};

export type FlowGraphEdge = {
    from: string;
    to: string;
    label?: string;
};

export type FlowGraph = {
    nodes: FlowGraphNode[];
    edges: FlowGraphEdge[];
    branchChildIds: Set<string>;
    reachableIds: Set<string>;
};

export function explicitNext(step: FlowStep): string | null {
    if ("next_step_id" in step && typeof step.next_step_id === "string" && step.next_step_id.trim()) {
        return step.next_step_id;
    }
    return null;
}

export function nextStepIdLinear(steps: FlowStep[], currentId: string): string | null {
    const idx = steps.findIndex((s) => s.id === currentId);
    return idx >= 0 ? steps.slice(idx + 1).find((s) => s.type !== "note")?.id ?? null : null;
}

export function flowBranchChildren(steps: FlowStep[]) {
    const childIds = new Set<string>();
    for (const step of steps) {
        if (step.type === "condition") {
            const trueId = step.config?.if_true_step_id?.trim();
            const falseId = step.config?.if_false_step_id?.trim();
            if (trueId) childIds.add(trueId);
            if (falseId) childIds.add(falseId);
        }
        if (step.type === "switch") {
            for (const item of step.config?.cases ?? []) {
                const target = item.step_id?.trim();
                if (target) childIds.add(target);
            }
            const fallback = step.config?.default_step_id?.trim();
            if (fallback) childIds.add(fallback);
        }
        if (step.type === "parallel") {
            for (const target of step.config?.branch_step_ids ?? []) {
                if (target.trim()) childIds.add(target.trim());
            }
        }
    }
    return childIds;
}

export function buildFlowGraph(steps: FlowStep[]): FlowGraph {
    const byId = new Map(steps.map((step) => [step.id, step]));
    const branchChildIds = flowBranchChildren(steps);
    const nodes: FlowGraphNode[] = [];
    const edges: FlowGraphEdge[] = [];
    const reachableIds = new Set<string>();
    const queue: Array<{ id: string; depth: number; lane: number }> = [];
    const rootId = steps[0]?.id;
    if (!rootId) return { nodes, edges, branchChildIds, reachableIds };

    queue.push({ id: rootId, depth: 0, lane: 0 });

    while (queue.length) {
        const current = queue.shift();
        if (!current) break;
        if (reachableIds.has(current.id)) continue;

        const step = byId.get(current.id);
        if (!step) continue;
        reachableIds.add(step.id);
        nodes.push({ id: step.id, step, x: current.lane, y: current.depth });

        if (step.type === "note") continue;

        if (step.type === "condition") {
            const fallback = nextStepIdLinear(steps, step.id);
            const trueId = step.config?.if_true_step_id?.trim() || fallback || undefined;
            const falseId = step.config?.if_false_step_id?.trim() || fallback || undefined;

            if (trueId && byId.has(trueId)) {
                edges.push({ from: step.id, to: trueId, label: "True" });
                queue.push({ id: trueId, depth: current.depth + 1, lane: current.lane - 1 });
            }
            if (falseId && byId.has(falseId) && falseId !== trueId) {
                edges.push({ from: step.id, to: falseId, label: "False" });
                queue.push({ id: falseId, depth: current.depth + 1, lane: current.lane + 1 });
            }
            continue;
        }

        if (step.type === "switch") {
            const routed = [
                ...(step.config?.cases ?? []).map((item) => ({
                    id: item.step_id?.trim(),
                    label: item.value?.trim() || "Case",
                })),
                { id: step.config?.default_step_id?.trim() || undefined, label: "Default" },
            ].filter((item): item is { id: string; label: string } => !!item.id && byId.has(item.id));

            routed.forEach((item, idx) => {
                edges.push({ from: step.id, to: item.id, label: item.label });
                queue.push({
                    id: item.id,
                    depth: current.depth + 1,
                    lane: current.lane + idx - (routed.length - 1) / 2,
                });
            });
            continue;
        }

        if (step.type === "parallel") {
            const branches = (step.config?.branch_step_ids ?? [])
                .map((id, idx) => ({ id: id.trim(), label: `Par ${idx + 1}` }))
                .filter((item) => item.id && byId.has(item.id));

            branches.forEach((item, idx) => {
                edges.push({ from: step.id, to: item.id, label: item.label });
                queue.push({
                    id: item.id,
                    depth: current.depth + 1,
                    lane: current.lane + idx - (branches.length - 1) / 2,
                });
            });

            const next = explicitNext(step) ?? (branchChildIds.has(step.id) ? null : nextStepIdLinear(steps, step.id));
            if (next && byId.has(next)) {
                edges.push({ from: step.id, to: next, label: "Puis" });
                queue.push({ id: next, depth: current.depth + 2, lane: current.lane });
            }
            continue;
        }

        const next = explicitNext(step) ?? (branchChildIds.has(step.id) ? null : nextStepIdLinear(steps, step.id));
        if (next && byId.has(next)) {
            edges.push({ from: step.id, to: next });
            queue.push({ id: next, depth: current.depth + 1, lane: current.lane });
        }
    }

    const maxY = Math.max(...nodes.map((node) => node.y), 0);
    let orphanLane = 3;
    for (const step of steps) {
        if (reachableIds.has(step.id)) continue;
        nodes.push({
            id: step.id,
            step,
            x: orphanLane,
            y: maxY + 1,
            orphan: true,
        });
        orphanLane++;
    }

    return { nodes, edges, branchChildIds, reachableIds };
}
