"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
    CheckCircle2,
    Circle,
    FileText,
    GitBranch,
    ListChecks,
    MessageSquare,
    Minus,
    MoreHorizontal,
    Plus,
    Sparkles,
    Trash2,
    X,
} from "lucide-react";
import type { FlowConfig, FlowStep, FlowStepType } from "@/app/components/shared/types";
import { DICTS, type I18nKey, type Locale } from "@/app/i18n/dictionaries";

type CanvasNode = {
    id: string;
    kind: FlowStepType;
    title: string;
    subtitle?: string;
    intentLabel: string;
    technicalTag?: string;
    visualColor: string;
    visualIcon: string;
    x: number;
    y: number;
};

type CanvasEdge = {
    from: string;
    to: string;
    label?: "True" | "False";
};

const CARD_W = 280;
const CARD_H = 132;
const GAP_X = 360;
const GAP_Y = 170;
const PAD_X = 100;
const PAD_Y = 70;
const MIN_SCALE = 0.45;
const MAX_SCALE = 1.9;
const LOCALE_STORAGE_KEY = "mike_locale";

const COLOR_OPTIONS = [
    { value: "cyan", className: "bg-cyan-100 text-cyan-700" },
    { value: "sky", className: "bg-sky-100 text-sky-700" },
    { value: "amber", className: "bg-amber-100 text-amber-700" },
    { value: "violet", className: "bg-violet-100 text-violet-700" },
    { value: "lime", className: "bg-lime-100 text-lime-700" },
    { value: "rose", className: "bg-rose-100 text-rose-700" },
    { value: "slate", className: "bg-slate-100 text-slate-700" },
] as const;

const ICON_OPTIONS = [
    { value: "none", label: "Aucun", Icon: Circle },
    { value: "file", label: "Document", Icon: FileText },
    { value: "list", label: "Choix", Icon: ListChecks },
    { value: "branch", label: "Branche", Icon: GitBranch },
    { value: "sparkles", label: "IA", Icon: Sparkles },
    { value: "message", label: "Message", Icon: MessageSquare },
    { value: "check", label: "Resultat", Icon: CheckCircle2 },
] as const;

function currentLocale(): Locale {
    if (typeof window === "undefined") return "en";
    const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === "fr" || stored === "en") return stored;
    const lang = (navigator.language || "").toLowerCase();
    return lang.startsWith("fr") ? "fr" : "en";
}

function tr(key: I18nKey): string {
    const locale = currentLocale();
    return DICTS[locale][key] ?? DICTS.en[key] ?? String(key);
}

function makeId(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function stepLabel(step: FlowStep) {
    if (step.type === "documents") return tr("flow.step.documents");
    if (step.type === "selection") return tr("flow.step.selection");
    if (step.type === "condition") return tr("flow.step.condition");
    if (step.type === "prompt") return tr("flow.step.prompt");
    return tr("flow.step.response");
}

function defaultVisualColor(type: FlowStepType) {
    if (type === "documents") return "cyan";
    if (type === "selection") return "sky";
    if (type === "condition") return "amber";
    if (type === "prompt") return "violet";
    return "lime";
}

function defaultVisualIcon(type: FlowStepType) {
    if (type === "documents") return "file";
    if (type === "selection") return "list";
    if (type === "condition") return "branch";
    if (type === "prompt") return "sparkles";
    return "message";
}

function colorClass(value: string) {
    return COLOR_OPTIONS.find((option) => option.value === value)?.className ?? COLOR_OPTIONS[0].className;
}

function iconFor(value: string) {
    return ICON_OPTIONS.find((option) => option.value === value)?.Icon ?? Circle;
}

function stepSubtitle(step: FlowStep): string | undefined {
    const customSubtitle = step.config?.subtitle?.trim();
    if (customSubtitle) return customSubtitle;
    if (step.type === "documents") return tr("flow.subtitle.documents");
    if (step.type === "selection")
        return step.config?.prompt?.trim() || tr("flow.subtitle.selection_default");
    if (step.type === "condition") return `${step.config?.var ?? "var"} == ${step.config?.equals ?? "value"}`;
    if (step.type === "prompt")
        return (step.config?.prompt_md ?? "").split("\n").find((line) => line.trim()) ?? tr("flow.subtitle.prompt_default");
    return `${tr("flow.intent.response")} ${step.config?.source_var ?? "final"}`;
}

function stepIntentLabel(step: FlowStep): string {
    if (step.type === "documents") return tr("flow.intent.documents");
    if (step.type === "selection") return tr("flow.intent.selection");
    if (step.type === "condition") return tr("flow.intent.condition");
    if (step.type === "prompt") return tr("flow.intent.prompt");
    return tr("flow.intent.response");
}

function stepTechnicalTag(step: FlowStep): string | undefined {
    if (step.type === "selection") {
        const value = (step.config?.var ?? "").trim();
        return value ? `${tr("flow.tag.variable")}: ${value}` : undefined;
    }
    if (step.type === "prompt") {
        const value = (step.config?.output_var ?? "").trim();
        return value ? `${tr("flow.tag.output")}: ${value}` : undefined;
    }
    if (step.type === "response") {
        const value = (step.config?.source_var ?? "").trim();
        return value ? `${tr("flow.tag.shows")}: ${value}` : undefined;
    }
    return undefined;
}

function defaultStep(type: FlowStepType): FlowStep {
    if (type === "documents") return { id: makeId("documents"), type: "documents", title: tr("flow.step.documents"), config: {} };
    if (type === "selection")
        return {
            id: makeId("selection"),
            type: "selection",
            title: tr("flow.step.selection"),
            config: { prompt: "Select one option.", choices: ["Option A", "Option B"], var: "Selection" },
        };
    if (type === "condition")
        return {
            id: makeId("condition"),
            type: "condition",
            title: tr("flow.step.condition"),
            config: { var: "Selection", equals: "Option A" },
        };
    if (type === "prompt")
        return {
            id: makeId("prompt"),
            type: "prompt",
            title: tr("flow.step.prompt"),
            config: { prompt_md: "Write your instructions here.\n\n{{documents}}", output_var: "final" },
        };
    return { id: makeId("response"), type: "response", title: tr("flow.step.response"), config: { source_var: "final" } };
}

function explicitNext(step: FlowStep): string | null {
    if ("next_step_id" in step && typeof step.next_step_id === "string" && step.next_step_id.trim()) return step.next_step_id;
    return null;
}

function nextStepIdLinear(steps: FlowStep[], currentId: string): string | null {
    const idx = steps.findIndex((s) => s.id === currentId);
    return idx >= 0 ? steps[idx + 1]?.id ?? null : null;
}

function flowBranchChildren(steps: FlowStep[]) {
    const childIds = new Set<string>();
    for (const step of steps) {
        if (step.type !== "condition") continue;
        const t = step.config?.if_true_step_id?.trim();
        const f = step.config?.if_false_step_id?.trim();
        if (t) childIds.add(t);
        if (f) childIds.add(f);
    }
    return childIds;
}

function buildGraph(steps: FlowStep[]) {
    const byId = new Map(steps.map((s) => [s.id, s]));
    const branchChildren = flowBranchChildren(steps);
    const nodes: CanvasNode[] = [];
    const edges: CanvasEdge[] = [];
    const visited = new Set<string>();
    const queue: Array<{ id: string; depth: number; lane: number }> = [];
    const rootId = steps[0]?.id;
    if (!rootId) return { nodes, edges };
    queue.push({ id: rootId, depth: 0, lane: 0 });

    while (queue.length) {
        const current = queue.shift();
        if (!current) break;
        if (visited.has(current.id)) continue;
        const step = byId.get(current.id);
        if (!step) continue;
        visited.add(step.id);

        nodes.push({
            id: step.id,
            kind: step.type,
            title: step.title?.trim() || stepLabel(step),
            subtitle: stepSubtitle(step),
            intentLabel: stepIntentLabel(step),
            technicalTag: stepTechnicalTag(step),
            visualColor: step.config?.visual_color?.trim() || defaultVisualColor(step.type),
            visualIcon: step.config?.visual_icon?.trim() || defaultVisualIcon(step.type),
            x: current.lane,
            y: current.depth,
        });

        if (step.type === "condition") {
            const fallback = nextStepIdLinear(steps, step.id);
            const trueId = step.config?.if_true_step_id?.trim() || fallback || undefined;
            const falseId = step.config?.if_false_step_id?.trim() || fallback || undefined;
            if (trueId && byId.has(trueId)) {
                edges.push({ from: step.id, to: trueId, label: "True" });
                queue.push({ id: trueId, depth: current.depth + 1, lane: current.lane - 1 });
            }
            if (falseId && byId.has(falseId)) {
                edges.push({ from: step.id, to: falseId, label: "False" });
                queue.push({ id: falseId, depth: current.depth + 1, lane: current.lane + 1 });
            }
            continue;
        }

        const explicit = explicitNext(step);
        const fallback = nextStepIdLinear(steps, step.id);
        const next = explicit ?? (branchChildren.has(step.id) ? null : fallback);
        if (next && byId.has(next)) {
            edges.push({ from: step.id, to: next });
            queue.push({ id: next, depth: current.depth + 1, lane: current.lane });
        }
    }

    const maxY = Math.max(...nodes.map((n) => n.y), 0);
    let orphanLane = 3;
    for (const step of steps) {
        if (visited.has(step.id)) continue;
        nodes.push({
            id: step.id,
            kind: step.type,
            title: step.title?.trim() || stepLabel(step),
            subtitle: stepSubtitle(step),
            intentLabel: stepIntentLabel(step),
            technicalTag: stepTechnicalTag(step),
            visualColor: step.config?.visual_color?.trim() || defaultVisualColor(step.type),
            visualIcon: step.config?.visual_icon?.trim() || defaultVisualIcon(step.type),
            x: orphanLane,
            y: maxY + 1,
        });
        orphanLane++;
    }

    return { nodes, edges };
}

function edgePath(a: CanvasNode, b: CanvasNode) {
    const x1 = PAD_X + (a.x + 2) * GAP_X + CARD_W / 2;
    const y1 = PAD_Y + a.y * GAP_Y + CARD_H;
    const x2 = PAD_X + (b.x + 2) * GAP_X + CARD_W / 2;
    const y2 = PAD_Y + b.y * GAP_Y;
    const midY = y1 + (y2 - y1) / 2;
    return {
        path: `M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`,
        labelX: (x1 + x2) / 2,
        labelY: midY - 8,
    };
}

export function defaultFlowConfig(): FlowConfig {
    const documents: FlowStep = defaultStep("documents");
    const selection: FlowStep = {
        id: makeId("selection"),
        type: "selection",
        title: "Selection",
        config: {
            prompt: "Select whether they represent the buyer or the supplier.",
            choices: ["Option A", "Option B"],
            var: "Selection",
        },
    };
    const condition: FlowStep = {
        id: makeId("condition"),
        type: "condition",
        title: "Condition",
        config: { var: "Selection", equals: "Option A" },
    };
    const promptA: FlowStep = {
        id: makeId("prompt"),
        type: "prompt",
        title: "Prompt A",
        config: { prompt_md: "Write branch A instructions.\n\n{{documents}}", output_var: "branchA" },
    };
    const promptB: FlowStep = {
        id: makeId("prompt"),
        type: "prompt",
        title: "Prompt B",
        config: { prompt_md: "Write branch B instructions.\n\n{{documents}}", output_var: "branchB" },
    };
    const responseA: FlowStep = {
        id: makeId("response"),
        type: "response",
        title: "Response",
        config: { source_var: "branchA" },
    };
    const responseB: FlowStep = {
        id: makeId("response"),
        type: "response",
        title: "Response",
        config: { source_var: "branchB" },
    };
    if (documents.type !== "condition") documents.next_step_id = selection.id;
    selection.next_step_id = condition.id;
    if (condition.type === "condition") {
        condition.config = { ...(condition.config ?? {}), if_true_step_id: promptA.id, if_false_step_id: promptB.id };
    }
    promptA.next_step_id = responseA.id;
    promptB.next_step_id = responseB.id;
    return { version: 1, steps: [documents, selection, condition, promptA, promptB, responseA, responseB] };
}

interface Props {
    value: FlowConfig;
    onChange: (next: FlowConfig) => void;
    readOnly?: boolean;
    centerFirstBlockOnMount?: boolean;
}

export function FlowEditor({ value, onChange, readOnly = false, centerFirstBlockOnMount = false }: Props) {
    const steps = value.steps ?? [];
    const graph = useMemo(() => buildGraph(steps), [steps]);
    const nodesById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes]);
    const [selectedId, setSelectedId] = useState<string | null>(steps[0]?.id ?? null);
    const [menuId, setMenuId] = useState<string | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [viewport, setViewport] = useState({ x: 0, y: 0, scale: 1 });
    const [dragging, setDragging] = useState(false);
    const panStartRef = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLDivElement>(null);
    const centeredOnMountRef = useRef(false);

    useEffect(() => {
        if (!selectedId || !steps.some((s) => s.id === selectedId)) setSelectedId(steps[0]?.id ?? null);
    }, [selectedId, steps]);

    useEffect(() => {
        function onClick(e: MouseEvent) {
            if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuId(null);
        }
        document.addEventListener("mousedown", onClick);
        return () => document.removeEventListener("mousedown", onClick);
    }, []);

    useEffect(() => {
        if (!centerFirstBlockOnMount || centeredOnMountRef.current) return;
        const firstNode = graph.nodes[0];
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!firstNode || !rect) return;

        const left = PAD_X + (firstNode.x + 2) * GAP_X;
        const top = PAD_Y + firstNode.y * GAP_Y;
        const nodeCenterX = left + CARD_W / 2;
        const nodeCenterY = top + CARD_H / 2;

        centeredOnMountRef.current = true;
        setSelectedId(firstNode.id);
        setViewport({
            x: rect.width / 2 - nodeCenterX,
            y: rect.height / 2 - nodeCenterY,
            scale: 1,
        });
    }, [centerFirstBlockOnMount, graph.nodes]);

    const selected = useMemo(() => steps.find((s) => s.id === selectedId) ?? null, [selectedId, steps]);
    const editing = useMemo(() => steps.find((s) => s.id === editingId) ?? null, [editingId, steps]);
    const forbiddenNext = useMemo(() => {
        const map = new Map<string, Set<string>>();
        for (const step of steps) {
            if (step.type !== "condition") continue;
            const a = step.config?.if_true_step_id?.trim();
            const b = step.config?.if_false_step_id?.trim();
            if (!a || !b || a === b) continue;
            if (!map.has(a)) map.set(a, new Set());
            if (!map.has(b)) map.set(b, new Set());
            map.get(a)?.add(b);
            map.get(b)?.add(a);
        }
        return map;
    }, [steps]);

    function setStep(next: FlowStep) {
        const nextSteps = steps.map((s) => (s.id === next.id ? next : s)).map((s) => {
            if (s.type === "condition" || s.type === "response") return s;
            const bad = forbiddenNext.get(s.id);
            if (!bad || !s.next_step_id || !bad.has(s.next_step_id)) return s;
            return { ...s, next_step_id: undefined };
        });
        onChange({ ...value, steps: nextSteps });
    }

    function addStandalone(type: FlowStepType) {
        const next = defaultStep(type);
        onChange({ ...value, steps: [...steps, next] });
        setSelectedId(next.id);
        setMenuId(null);
    }

    function addBelow(sourceId: string, type: FlowStepType) {
        const source = steps.find((s) => s.id === sourceId);
        if (!source) return;
        const next = defaultStep(type);
        if (source.type !== "condition" && source.type !== "response") {
            const updatedSource = { ...source, next_step_id: next.id };
            const nextSteps = steps.map((s) => (s.id === source.id ? updatedSource : s));
            onChange({ ...value, steps: [...nextSteps, next] });
        } else {
            onChange({ ...value, steps: [...steps, next] });
        }
        setSelectedId(next.id);
        setMenuId(null);
    }

    function addConnectedResponse(sourceId: string) {
        const source = steps.find((s) => s.id === sourceId);
        if (!source || source.type === "condition" || source.type === "response") return;
        const response = defaultStep("response");
        const nextSteps = steps.map((s) => (s.id === source.id ? { ...s, next_step_id: response.id } : s));
        onChange({ ...value, steps: [...nextSteps, response] });
        setSelectedId(response.id);
        setMenuId(null);
    }

    function splitWithCondition(sourceId: string) {
        const source = steps.find((s) => s.id === sourceId);
        if (!source || source.type === "condition" || source.type === "response") return;
        const conditionId = makeId("condition");
        const promptAId = makeId("prompt");
        const promptBId = makeId("prompt");
        const condition: FlowStep = {
            id: conditionId,
            type: "condition",
            title: "Condition",
            config: {
                var: source.type === "selection" ? source.config?.var ?? "Selection" : "Selection",
                equals: "Option A",
                if_true_step_id: promptAId,
                if_false_step_id: promptBId,
            },
        };
        const promptA: FlowStep = {
            id: promptAId,
            type: "prompt",
            title: "Prompt A",
            config: { prompt_md: "Write branch A instructions.\n\n{{documents}}", output_var: "branchA" },
        };
        const promptB: FlowStep = {
            id: promptBId,
            type: "prompt",
            title: "Prompt B",
            config: { prompt_md: "Write branch B instructions.\n\n{{documents}}", output_var: "branchB" },
        };
        const updatedSource = { ...source, next_step_id: conditionId };
        const nextSteps = steps.map((s) => (s.id === source.id ? updatedSource : s));
        onChange({ ...value, steps: [...nextSteps, condition, promptA, promptB] });
        setSelectedId(conditionId);
        setMenuId(null);
    }

    function removeStep(stepId: string) {
        const stepToRemove = steps.find((s) => s.id === stepId);
        const removeIds = new Set<string>([stepId]);

        if (stepToRemove?.type === "condition") {
            const children = [
                stepToRemove.config?.if_true_step_id?.trim(),
                stepToRemove.config?.if_false_step_id?.trim(),
            ].filter((id): id is string => !!id);
            const byId = new Map(steps.map((s) => [s.id, s]));

            for (const rootId of children) {
                const stack = [rootId];
                while (stack.length) {
                    const currentId = stack.pop();
                    if (!currentId || removeIds.has(currentId)) continue;
                    const current = byId.get(currentId);
                    if (!current) continue;
                    removeIds.add(currentId);

                    if (current.type === "condition") {
                        const trueId = current.config?.if_true_step_id?.trim();
                        const falseId = current.config?.if_false_step_id?.trim();
                        if (trueId) stack.push(trueId);
                        if (falseId) stack.push(falseId);
                    }
                    if ("next_step_id" in current && current.next_step_id?.trim()) {
                        stack.push(current.next_step_id.trim());
                    }
                }
            }
        }

        const nextSteps = steps
            .filter((s) => !removeIds.has(s.id))
            .map((s) => {
                if (s.type === "condition") {
                    const cfg = { ...(s.config ?? {}) };
                    if (cfg.if_true_step_id && removeIds.has(cfg.if_true_step_id)) cfg.if_true_step_id = undefined;
                    if (cfg.if_false_step_id && removeIds.has(cfg.if_false_step_id)) cfg.if_false_step_id = undefined;
                    return { ...s, config: cfg };
                }
                if (s.type === "response") return s;
                if (s.next_step_id && removeIds.has(s.next_step_id)) return { ...s, next_step_id: undefined };
                return s;
            });
        onChange({ ...value, steps: nextSteps });
        setSelectedId(nextSteps[0]?.id ?? null);
        setMenuId(null);
    }

    function onCanvasMouseDown(e: React.MouseEvent) {
        const target = e.target as HTMLElement;
        // Middle-click drag should pan even when starting on a node (except interactive controls),
        // and it must not trigger browser autoscroll.
        if (e.button === 1) {
            if (target.closest("button, a, input, textarea, select")) return;
        } else if (e.button === 0) {
            if (target.closest("[data-node]")) return;
        } else {
            return;
        }
        e.preventDefault();
        setDragging(true);
        panStartRef.current = { x: e.clientX, y: e.clientY, vx: viewport.x, vy: viewport.y };
    }

    function onCanvasMouseMove(e: React.MouseEvent) {
        const start = panStartRef.current;
        if (!dragging || !start) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        setViewport((v) => ({ ...v, x: start.vx + dx, y: start.vy + dy }));
    }

    function stopDrag() {
        setDragging(false);
        panStartRef.current = null;
    }

    function applyWheelZoom(clientX: number, clientY: number, deltaY: number) {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        const px = clientX - rect.left;
        const py = clientY - rect.top;
        const delta = deltaY < 0 ? 1.08 : 0.92;
        setViewport((v) => {
            const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * delta));
            const worldX = (px - v.x) / v.scale;
            const worldY = (py - v.y) / v.scale;
            const nx = px - worldX * nextScale;
            const ny = py - worldY * nextScale;
            return { x: nx, y: ny, scale: nextScale };
        });
    }

    useEffect(() => {
        const el = canvasRef.current;
        if (!el) return;
        const handler = (e: WheelEvent) => {
            // Prevent page scroll while zooming the canvas.
            e.preventDefault();
            applyWheelZoom(e.clientX, e.clientY, e.deltaY);
        };
        el.addEventListener("wheel", handler, { passive: false });
        return () => el.removeEventListener("wheel", handler as any);
    }, [canvasRef]);

    const maxY = Math.max(...graph.nodes.map((n) => n.y), 0);
    const canvasHeight = PAD_Y * 2 + (maxY + 1) * GAP_Y + CARD_H + 120;
    const canvasWidth = 1800;

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between">
                <div>
                    <p className="text-sm font-semibold text-gray-800">{tr("flow.canvas.title")}</p>
                    <p className="text-xs text-gray-500">{tr("flow.canvas.hint")}</p>
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setViewport((v) => ({ ...v, scale: Math.max(MIN_SCALE, v.scale - 0.1) }))} className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50">
                        <Minus className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => setViewport({ x: 0, y: 0, scale: 1 })} className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50">
                        {tr("flow.canvas.reset_view")}
                    </button>
                    <button type="button" onClick={() => setViewport((v) => ({ ...v, scale: Math.min(MAX_SCALE, v.scale + 0.1) }))} className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50">
                        <Plus className="h-3.5 w-3.5" />
                    </button>
                    {!readOnly && (
                        <>
                            <button type="button" onClick={() => addStandalone("selection")} className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                {tr("flow.toolbar.add_selection")}
                            </button>
                            <button type="button" onClick={() => addStandalone("condition")} className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                <GitBranch className="h-3 w-3" />
                                {tr("flow.toolbar.condition")}
                            </button>
                            <button type="button" onClick={() => addStandalone("prompt")} className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                {tr("flow.toolbar.add_prompt")}
                            </button>
                            <button type="button" onClick={() => addStandalone("response")} className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50">
                                {tr("flow.toolbar.add_response")}
                            </button>
                        </>
                    )}
                </div>
            </div>

            <div
                ref={canvasRef}
                className={`relative h-[72vh] overflow-hidden rounded-2xl border border-gray-200 bg-white ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
                onMouseDown={onCanvasMouseDown}
                onMouseMove={onCanvasMouseMove}
                onMouseUp={stopDrag}
                onMouseLeave={stopDrag}
                onAuxClick={(e) => {
                    if (e.button === 1) e.preventDefault();
                }}
                style={{
                    backgroundImage: "radial-gradient(circle at 1px 1px, rgba(156,163,175,0.28) 1px, transparent 0)",
                    backgroundSize: "20px 20px",
                    backgroundColor: "#fafafa",
                    overscrollBehavior: "contain",
                }}
            >
                <div
                    className="absolute left-0 top-0"
                    style={{
                        width: canvasWidth,
                        height: canvasHeight,
                        transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`,
                        transformOrigin: "0 0",
                    }}
                >
                    <svg className="absolute inset-0 h-full w-full pointer-events-none">
                        {graph.edges.map((edge, idx) => {
                            const a = nodesById.get(edge.from);
                            const b = nodesById.get(edge.to);
                            if (!a || !b) return null;
                            const { path, labelX, labelY } = edgePath(a, b);
                            return (
                                <g key={`${edge.from}-${edge.to}-${idx}`}>
                                    <path d={path} stroke="#b6becd" strokeWidth="1.8" fill="none" />
                                    {edge.label ? (
                                        <text x={labelX} y={labelY} textAnchor="middle" fontSize="12" fill="#6b7280">
                                            {edge.label}
                                        </text>
                                    ) : null}
                                </g>
                            );
                        })}
                    </svg>

                    {graph.nodes.map((node) => {
                        const left = PAD_X + (node.x + 2) * GAP_X;
                        const top = PAD_Y + node.y * GAP_Y;
                        const selectedNode = node.id === selectedId;
                        const NodeIcon = iconFor(node.visualIcon);
                        return (
                            <div
                                key={node.id}
                                data-node="true"
                                className={`absolute rounded-xl border bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${
                                    selectedNode ? "border-gray-900 ring-2 ring-gray-900/10" : "border-gray-200"
                                }`}
                                style={{ left, top, width: CARD_W, minHeight: CARD_H }}
                                onMouseDown={(e) => e.stopPropagation()}
                            >
                                <div
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => setSelectedId(node.id)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            setSelectedId(node.id);
                                        }
                                    }}
                                    className="w-full text-left px-4 pt-3 pb-2"
                                >
                                    <div className="flex items-start justify-between">
                                        <div className="flex items-center gap-2">
                                            <span
                                                className={`inline-flex h-5 w-5 items-center justify-center rounded-md ${colorClass(node.visualColor)}`}
                                            >
                                                {node.visualIcon === "none" ? null : <NodeIcon className="h-3.5 w-3.5" />}
                                            </span>
                                            <p className="text-[22px]/none font-medium text-gray-900 tracking-tight">{node.title}</p>
                                        </div>
                                        {!readOnly && (
                                            <div className="relative" ref={menuId === node.id ? menuRef : undefined}>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        setSelectedId(node.id);
                                                        setMenuId((prev) => (prev === node.id ? null : node.id));
                                                    }}
                                                    className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                                                >
                                                    <MoreHorizontal className="h-4 w-4" />
                                                </button>
                                                {menuId === node.id && (
                                                    <div className="absolute right-0 z-40 mt-1 w-48 rounded-lg border border-gray-200 bg-white shadow-lg">
                                                        <button type="button" onClick={() => { setEditingId(node.id); setMenuId(null); }} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            {tr("flow.menu.modify")}
                                                        </button>
                                                        <button type="button" onClick={() => addBelow(node.id, "prompt")} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            {tr("flow.menu.add_below")}
                                                        </button>
                                                        <button type="button" onClick={() => splitWithCondition(node.id)} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            {tr("flow.ui.split_branch")}
                                                        </button>
                                                        <button type="button" onClick={() => addConnectedResponse(node.id)} className="w-full px-3 py-2 text-left text-xs text-gray-700 hover:bg-gray-50">
                                                            {tr("flow.menu.connect_to_response")}
                                                        </button>
                                                        <button type="button" onClick={() => removeStep(node.id)} className="w-full px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50">
                                                            Supprimer
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    <p className="mt-2 text-[13px] text-gray-600 line-clamp-2">
                                        {node.subtitle || "Aucune description pour l’instant."}
                                    </p>
                                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-2">
                                        <span className="inline-flex rounded-md bg-gray-100 px-2 py-1 text-[12px] font-medium text-gray-700">
                                            {node.intentLabel}
                                        </span>
                                        {node.technicalTag ? (
                                            <span className="truncate rounded-md bg-white px-1.5 py-0.5 text-[11px] text-gray-400">
                                                {node.technicalTag}
                                            </span>
                                        ) : null}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {editing && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/30 p-4">
                    <div className="w-full max-w-2xl rounded-2xl border border-gray-200 bg-white shadow-2xl">
                        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
                            <p className="text-sm font-semibold text-gray-800">{tr("flow.edit.modal_title")}</p>
                            <button type="button" onClick={() => setEditingId(null)} className="rounded-md border border-gray-200 p-1 text-gray-500 hover:bg-gray-50">
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="space-y-3 p-5">
                            <div>
                                <label className="text-xs text-gray-500">{tr("flow.edit.type")}</label>
                                <p className="mt-1 text-sm text-gray-800">{editing.type}</p>
                            </div>

                            <div>
                                <label className="text-xs text-gray-500">{tr("flow.edit.title")}</label>
                                <input
                                    disabled={readOnly}
                                    value={editing.title ?? ""}
                                    onChange={(e) => setStep({ ...editing, title: e.target.value })}
                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                />
                            </div>

                            <div>
                                <label className="text-xs text-gray-500">Sous-titre</label>
                                <input
                                    disabled={readOnly}
                                    value={editing.config?.subtitle ?? ""}
                                    onChange={(e) =>
                                        setStep({
                                            ...editing,
                                            config: { ...(editing.config ?? {}), subtitle: e.target.value || undefined },
                                        })
                                    }
                                    placeholder="Petit commentaire affiché sur la carte"
                                    className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs text-gray-500">Couleur</label>
                                    <div className="mt-1 flex flex-wrap gap-1.5">
                                        {COLOR_OPTIONS.map((option) => (
                                            <button
                                                key={option.value}
                                                type="button"
                                                disabled={readOnly}
                                                onClick={() =>
                                                    setStep({
                                                        ...editing,
                                                        config: { ...(editing.config ?? {}), visual_color: option.value },
                                                    })
                                                }
                                                className={`h-8 w-8 rounded-lg border transition-all ${option.className} ${
                                                    (editing.config?.visual_color ?? defaultVisualColor(editing.type)) === option.value
                                                        ? "border-gray-900 ring-2 ring-gray-900/10"
                                                        : "border-gray-200 hover:border-gray-300"
                                                }`}
                                                aria-label={`Couleur ${option.value}`}
                                            />
                                        ))}
                                    </div>
                                </div>
                                <div>
                                    <label className="text-xs text-gray-500">Pictogramme</label>
                                    <div className="mt-1 flex flex-wrap gap-1.5">
                                        {ICON_OPTIONS.map(({ value, label, Icon }) => (
                                            <button
                                                key={value}
                                                type="button"
                                                disabled={readOnly}
                                                title={label}
                                                onClick={() =>
                                                    setStep({
                                                        ...editing,
                                                        config: { ...(editing.config ?? {}), visual_icon: value },
                                                    })
                                                }
                                                className={`flex h-8 w-8 items-center justify-center rounded-lg border text-gray-600 transition-colors ${
                                                    (editing.config?.visual_icon ?? defaultVisualIcon(editing.type)) === value
                                                        ? "border-gray-900 bg-gray-100"
                                                        : "border-gray-200 hover:bg-gray-50"
                                                }`}
                                            >
                                                {value === "none" ? <span className="h-3 w-3 rounded-sm bg-current opacity-30" /> : <Icon className="h-4 w-4" />}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {editing.type === "selection" && (
                                <>
                                    <div>
                                        <label className="text-xs text-gray-500">{tr("flow.edit.question")}</label>
                                        <input
                                            disabled={readOnly}
                                            value={editing.config?.prompt ?? ""}
                                            onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), prompt: e.target.value } })}
                                            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500">{tr("flow.edit.collected_variable")}</label>
                                        <input
                                            disabled={readOnly}
                                            value={editing.config?.var ?? ""}
                                            onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), var: e.target.value } })}
                                            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500">{tr("flow.edit.choices_comma")}</label>
                                        <input
                                            disabled={readOnly}
                                            value={(editing.config?.choices ?? []).join(", ")}
                                            onChange={(e) =>
                                                setStep({
                                                    ...editing,
                                                    config: {
                                                        ...(editing.config ?? {}),
                                                        choices: e.target.value.split(",").map((x) => x.trim()).filter(Boolean),
                                                    },
                                                })
                                            }
                                            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                        />
                                    </div>
                                </>
                            )}

                            {editing.type === "condition" && (
                                <>
                                    <div>
                                        <label className="text-xs text-gray-500">Variable</label>
                                        <input
                                            disabled={readOnly}
                                            value={editing.config?.var ?? ""}
                                            onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), var: e.target.value } })}
                                            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500">Equals</label>
                                        <input
                                            disabled={readOnly}
                                            value={editing.config?.equals ?? ""}
                                            onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), equals: e.target.value } })}
                                            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                        />
                                    </div>
                                    <div className="grid grid-cols-2 gap-3">
                                        <div>
                                            <label className="text-xs text-gray-500">{tr("flow.ui.true_branch")}</label>
                                            <select
                                                disabled={readOnly}
                                                value={editing.config?.if_true_step_id ?? ""}
                                                onChange={(e) =>
                                                    setStep({
                                                        ...editing,
                                                        config: { ...(editing.config ?? {}), if_true_step_id: e.target.value || undefined },
                                                    })
                                                }
                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                            >
                                                <option value="">(linear fallback)</option>
                                                {steps.filter((s) => s.id !== editing.id).map((s) => (
                                                    <option key={s.id} value={s.id}>
                                                        {s.title || s.id}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="text-xs text-gray-500">{tr("flow.ui.false_branch")}</label>
                                            <select
                                                disabled={readOnly}
                                                value={editing.config?.if_false_step_id ?? ""}
                                                onChange={(e) =>
                                                    setStep({
                                                        ...editing,
                                                        config: { ...(editing.config ?? {}), if_false_step_id: e.target.value || undefined },
                                                    })
                                                }
                                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                            >
                                                <option value="">(linear fallback)</option>
                                                {steps.filter((s) => s.id !== editing.id).map((s) => (
                                                    <option key={s.id} value={s.id}>
                                                        {s.title || s.id}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>
                                </>
                            )}

                            {editing.type === "prompt" && (
                                <>
                                    <div>
                                        <label className="text-xs text-gray-500">Output variable</label>
                                        <input
                                            disabled={readOnly}
                                            value={editing.config?.output_var ?? ""}
                                            onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), output_var: e.target.value } })}
                                            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs text-gray-500">{tr("flow.ui.prompt_markdown")}</label>
                                        <textarea
                                            disabled={readOnly}
                                            value={editing.config?.prompt_md ?? ""}
                                            onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), prompt_md: e.target.value } })}
                                            className="mt-1 min-h-[140px] w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700 font-mono"
                                        />
                                    </div>
                                </>
                            )}

                            {editing.type === "response" && (
                                <div>
                                    <label className="text-xs text-gray-500">{tr("flow.ui.shows_variable")}</label>
                                    <input
                                        disabled={readOnly}
                                        value={editing.config?.source_var ?? ""}
                                        onChange={(e) => setStep({ ...editing, config: { ...(editing.config ?? {}), source_var: e.target.value } })}
                                        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                    />
                                </div>
                            )}

                            {editing.type !== "condition" && editing.type !== "response" && (
                                <div>
                                    <label className="text-xs text-gray-500">Étape suivante</label>
                                    <select
                                        disabled={readOnly}
                                        value={editing.next_step_id ?? ""}
                                        onChange={(e) => setStep({ ...editing, next_step_id: e.target.value || undefined })}
                                        className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700"
                                    >
                                        <option value="">(linear fallback)</option>
                                        {steps
                                            .filter((s) => s.id !== editing.id)
                                            .filter((s) => !forbiddenNext.get(editing.id)?.has(s.id))
                                            .map((s) => (
                                                <option key={s.id} value={s.id}>
                                                    {s.title || s.id}
                                                </option>
                                            ))}
                                    </select>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
