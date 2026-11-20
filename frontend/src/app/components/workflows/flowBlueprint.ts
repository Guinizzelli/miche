import { MODELS } from "@mike/client";
import type { FlowConfig, FlowStep, FlowStepType } from "@/app/components/shared/types";

const DEFAULT_PROMPT_MODEL_ID = "gpt-6.1-sol";
const ALLOWED_MODEL_IDS = new Set(MODELS.map((model) => model.id));

type BlueprintStep = Record<string, unknown>;

type Blueprint = {
    title?: unknown;
    steps?: unknown;
    notes?: unknown;
};

export type CompiledCanvasBlueprint = {
    title: string;
    flow: FlowConfig;
};

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function asString(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const items = value
        .map((item) => asString(item))
        .filter((item): item is string => !!item);
    return items.length ? items : undefined;
}

function makeBlueprintId(raw: unknown, fallback: string, seen: Set<string>) {
    const base =
        asString(raw)
            ?.replace(/[^A-Za-z0-9_-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 48) || fallback;
    let id = base;
    let i = 2;
    while (seen.has(id)) {
        id = `${base}-${i}`;
        i++;
    }
    seen.add(id);
    return id;
}

function stepType(value: unknown): FlowStepType | null {
    if (
        value === "documents" ||
        value === "selection" ||
        value === "condition" ||
        value === "switch" ||
        value === "parallel" ||
        value === "prompt" ||
        value === "response" ||
        value === "note"
    ) {
        return value;
    }
    return null;
}

function resolveId(value: unknown, idMap: Map<string, string>): string | undefined {
    const raw = asString(value);
    if (!raw) return undefined;
    return idMap.get(raw) ?? raw;
}

function defaultTitle(type: FlowStepType) {
    if (type === "documents") return "Documents";
    if (type === "selection") return "Selection";
    if (type === "condition") return "Condition";
    if (type === "switch") return "Switch";
    if (type === "parallel") return "Parallel";
    if (type === "prompt") return "Prompt";
    if (type === "response") return "Response";
    return "Note";
}

function compileStep(
    raw: BlueprintStep,
    index: number,
    idMap: Map<string, string>,
): FlowStep {
    const type = stepType(raw.type) ?? "prompt";
    const rawId = asString(raw.id) ?? `step-${index + 1}`;
    const id = idMap.get(rawId) ?? rawId;
    const title = asString(raw.title) ?? defaultTitle(type);
    const next_step_id = resolveId(raw.next ?? raw.next_step_id, idMap);
    const visual = {
        subtitle: asString(raw.subtitle),
        visual_color: asString(raw.color ?? raw.visual_color),
        visual_icon: asString(raw.icon ?? raw.visual_icon),
    };

    if (type === "documents") {
        return { id, type, title, next_step_id, config: { ...visual } };
    }

    if (type === "selection") {
        return {
            id,
            type,
            title,
            next_step_id,
            config: {
                prompt: asString(raw.prompt) ?? "Select one option.",
                choices: asStringArray(raw.choices) ?? ["Option A", "Option B"],
                var: asString(raw.var ?? raw.output_var) ?? "Selection",
                ...visual,
            },
        };
    }

    if (type === "condition") {
        const branches = asRecord(raw.branches);
        return {
            id,
            type,
            title,
            config: {
                var: asString(raw.var) ?? "Selection",
                equals: asString(raw.equals ?? raw.value) ?? "yes",
                if_true_step_id: resolveId(
                    raw.if_true ?? raw.true ?? branches?.true ?? branches?.yes,
                    idMap,
                ),
                if_false_step_id: resolveId(
                    raw.if_false ?? raw.false ?? branches?.false ?? branches?.no,
                    idMap,
                ),
                ...visual,
            },
        };
    }

    if (type === "switch") {
        const casesValue = raw.cases;
        const cases: { value: string; step_id?: string }[] = [];
        if (Array.isArray(casesValue)) {
            for (const item of casesValue) {
                const row = asRecord(item);
                if (!row) continue;
                const value = asString(row.value ?? row.case);
                if (!value) continue;
                cases.push({
                    value,
                    step_id: resolveId(row.step ?? row.step_id ?? row.to, idMap),
                });
            }
        } else {
            const record = asRecord(casesValue);
            if (record) {
                for (const [value, target] of Object.entries(record)) {
                    cases.push({ value, step_id: resolveId(target, idMap) });
                }
            }
        }
        return {
            id,
            type,
            title,
            config: {
                var: asString(raw.var) ?? "Selection",
                cases,
                default_step_id: resolveId(raw.default ?? raw.default_step_id, idMap),
                ...visual,
            },
        };
    }

    if (type === "prompt") {
        const model = asString(raw.model) ?? DEFAULT_PROMPT_MODEL_ID;
        if (model && !ALLOWED_MODEL_IDS.has(model)) {
            throw new Error(`Unsupported model "${model}" on step "${title}".`);
        }
        return {
            id,
            type,
            title,
            next_step_id,
            config: {
                prompt_md:
                    asString(raw.prompt_md ?? raw.prompt ?? raw.instructions) ??
                    "Write your instructions here.\n\n{{documents}}",
                output_var: asString(raw.output_var ?? raw.output) ?? (index === 0 ? "final" : `answer_${index + 1}`),
                model,
                ...visual,
            },
        };
    }

    if (type === "parallel") {
        const rawBranches = Array.isArray(raw.branches)
            ? raw.branches
            : Array.isArray(raw.branch_step_ids)
              ? raw.branch_step_ids
              : [];
        return {
            id,
            type,
            title,
            next_step_id,
            config: {
                branch_step_ids: rawBranches
                    .map((item) => resolveId(item, idMap))
                    .filter((item): item is string => !!item),
                ...visual,
            },
        };
    }

    if (type === "response") {
        return {
            id,
            type,
            title,
            next_step_id,
            config: {
                source_var: asString(raw.source_var ?? raw.source) ?? "final",
                ...visual,
            },
        };
    }

    return {
        id,
        type: "note",
        title,
        config: {
            text: asString(raw.text ?? raw.prompt) ?? title,
            shape: raw.shape === "arrow" ? "arrow" : "note",
            canvas_x: typeof raw.x === "number" ? raw.x : 220 + index * 36,
            canvas_y: typeof raw.y === "number" ? raw.y : 120 + index * 28,
            variant: raw.variant === "plain" || raw.variant === "callout" ? raw.variant : "boxed",
            ...visual,
        },
    };
}

export function compileCanvasBlueprint(input: unknown): CompiledCanvasBlueprint {
    const blueprint = asRecord(input) as Blueprint | null;
    if (!blueprint) throw new Error("Blueprint must be a JSON object.");

    const rawSteps = Array.isArray(blueprint.steps) ? blueprint.steps : [];
    if (!rawSteps.length) throw new Error("Blueprint must include a non-empty steps array.");

    const seen = new Set<string>();
    const idMap = new Map<string, string>();
    rawSteps.forEach((item, index) => {
        const raw = asRecord(item);
        if (!raw) throw new Error(`Step ${index + 1} must be an object.`);
        const externalId = asString(raw.id) ?? `step-${index + 1}`;
        idMap.set(externalId, makeBlueprintId(raw.id, `step-${index + 1}`, seen));
    });

    const steps = rawSteps.map((item, index) =>
        compileStep(asRecord(item) as BlueprintStep, index, idMap),
    );

    if (Array.isArray(blueprint.notes)) {
        blueprint.notes.forEach((item, index) => {
            const raw = asRecord(item);
            if (!raw) return;
            const id = makeBlueprintId(raw.id, `note-${index + 1}`, seen);
            steps.push(
                compileStep({ ...raw, id, type: "note" }, steps.length, idMap),
            );
        });
    }

    return {
        title: asString(blueprint.title) ?? "Imported canvas",
        flow: { version: 1, steps },
    };
}
