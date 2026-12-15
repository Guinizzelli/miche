import type {
    ProjectStyleDraft,
    ProjectStyleDraftProfileSet,
    ProjectStyleDraftSummary,
    ProjectStyleDraftV1,
    ProjectStyleDraftV1Pass,
    ProjectStyleDraftV1Summary,
    ProjectStyleAxis,
} from "@/app/lib/mikeApi";
import type { ProjectStyleDraftApi } from "@/app/lib/styleDraftApi";

const demoNow = "2026-11-25T12:00:00.000Z";
const profileSet: ProjectStyleDraftProfileSet = {
    extraction_run_id: "00000000-0000-4000-8000-000000000001",
    corpus_hash: "demo-corpus-hash",
    model_id: "simulation-locale",
    prompt_version: "profile-demo-v1",
    axes: ["vanilla", "styleprism", "musicalite", "finesse_lexicale", "interactions_stylistiques"],
    latest_created_at: demoNow,
};

const axisLabels: Record<ProjectStyleAxis, string> = {
    vanilla: "Analyse libre",
    styleprism: "StylePrism",
    musicalite: "Musicalité et prosodie",
    finesse_lexicale: "Finesse lexicale",
    interactions_stylistiques: "Interactions stylistiques",
};

const drafts = new Map<string, ProjectStyleDraft>();
const runs = new Map<string, ProjectStyleDraftV1>();

function makePass(runId: string, axis: ProjectStyleAxis, index: number, text: string, active = false): ProjectStyleDraftV1Pass {
    const quote = text.trim().split(/\s+/).slice(0, 10).join(" ");
    const hasQuote = quote.length >= 10;
    return {
        id: `${runId}-pass-${index}`,
        axis,
        axis_label: axisLabels[axis],
        pass_index: index,
        status: active ? "awaiting_selection" : "queued",
        input_text: text,
        recipe_snapshot: { demo: true },
        authentic_examples: [{
            rule_id: "demo-rule",
            observation_id: "demo-observation",
            quote: "Extrait fictif, uniquement destiné à la démonstration.",
        }],
        diagnosis: active ? {
            overall_assessment: "Simulation d’un diagnostic : ce repère sert uniquement à parcourir l’interface, il ne vient ni d’un modèle ni d’un corpus réel.",
            recommendation: hasQuote ? "rewrite" : "keep",
            issues: hasQuote ? [{
                issue_id: `${runId}-issue-${index}`,
                span_id: "p-0",
                quote,
                diagnosis: "Observation fictive pour montrer l’ancrage du diagnostic dans une portion exacte du texte.",
                suggested_direction: "Comparer une variation légère tout en gardant les faits et le sens.",
                related_rule_ids: ["demo-rule"],
                priority: "medium",
            }] : [],
            preserve: ["Les faits, la chronologie et le sens du texte"],
        } : null,
        variants: active && hasQuote ? [
            {
                id: "variant_1",
                text: `${text}\n\n[Variation fictive 1 : formulation légèrement resserrée.]`,
                changes_issue_ids: [`${runId}-issue-${index}`],
                rationale: "Variation simulée pour vérifier l’affichage d’une proposition complète.",
                content_integrity: "needs_review",
            },
            {
                id: "variant_2",
                text: `${text}\n\n[Variation fictive 2 : rythme et enchaînement ajustés.]`,
                changes_issue_ids: [`${runId}-issue-${index}`],
                rationale: "Seconde variation simulée, sans valeur d’évaluation stylistique.",
                content_integrity: "needs_review",
            },
        ] : [],
        selected_variant_id: null,
        selected_text: null,
        input_tokens: null,
        output_tokens: null,
        duration_ms: 0,
        error_code: null,
    };
}

function summarizeDraft(draft: ProjectStyleDraft): ProjectStyleDraftSummary {
    return {
        id: draft.id,
        mode: draft.mode,
        status: draft.status,
        model_id: draft.model_id,
        prompt_version: draft.prompt_version,
        duration_ms: draft.duration_ms,
        error_code: draft.error_code,
        created_at: draft.created_at,
        preview: draft.v0_text?.slice(0, 140) ?? "Démo locale",
    };
}

function summarizeRun(run: ProjectStyleDraftV1): ProjectStyleDraftV1Summary {
    return {
        id: run.id,
        status: run.status,
        selected_axes: run.selected_axes,
        current_pass_index: run.current_pass_index,
        model_id: run.model_id,
        created_at: run.created_at,
        updated_at: run.updated_at,
        error_code: run.error_code,
    };
}

export const styleDraftDemoApi: ProjectStyleDraftApi = {
    async createProjectStyleDraft({ mode, input }) {
        const id = `demo-draft-${crypto.randomUUID()}`;
        const text = mode === "draft"
            ? input
            : `Texte fictif créé pour la consigne « ${input.trim()} ». Cette sortie est une simulation locale et ne constitue pas une rédaction par modèle.`;
        const draft: ProjectStyleDraft = {
            id,
            mode,
            status: "completed",
            original_input: input,
            input_hash: "demo-input-hash",
            v0_text: text,
            raw_result: null,
            content_constraints: ["Aucune contrainte réelle : parcours de démonstration."],
            uncertainties: [],
            model_id: "SIMULATION LOCALE",
            prompt_version: "demo-v1",
            input_tokens: null,
            output_tokens: null,
            duration_ms: 0,
            error_code: null,
            created_at: new Date().toISOString(),
        };
        drafts.set(id, draft);
        return draft;
    },

    async listProjectStyleDrafts() {
        return [...drafts.values()].map(summarizeDraft).reverse();
    },

    async getProjectStyleDraft(_projectId, draftId) {
        const draft = drafts.get(draftId);
        if (!draft) throw new Error("Rédaction de démonstration introuvable.");
        return draft;
    },

    async listProjectStyleDraftProfileSets() {
        return [profileSet];
    },

    async createProjectStyleDraftV1({ draftId, axes, emphasizeMusicality }) {
        const draft = drafts.get(draftId);
        if (!draft?.v0_text || axes.length === 0) throw new Error("V0 ou axe manquant dans la démo.");
        const id = `demo-run-${crypto.randomUUID()}`;
        const run: ProjectStyleDraftV1 = {
            id,
            source_draft_id: draftId,
            status: "awaiting_selection",
            model_id: "SIMULATION LOCALE",
            profile_model_id: profileSet.model_id,
            profile_prompt_version: profileSet.prompt_version,
            profile_extraction_run_id: profileSet.extraction_run_id,
            profile_corpus_hash: profileSet.corpus_hash,
            selected_axes: axes,
            current_pass_index: 0,
            current_text: draft.v0_text,
            emphasize_musicality: emphasizeMusicality,
            prompt_version: "demo-v1",
            error_code: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            passes: axes.map((axis, index) => makePass(id, axis, index, draft.v0_text!, index === 0)),
        };
        runs.set(id, run);
        return run;
    },

    async getProjectStyleDraftV1(_projectId, runId) {
        const run = runs.get(runId);
        if (!run) throw new Error("Session de démonstration introuvable.");
        return run;
    },

    async listProjectStyleDraftV1Runs(_projectId, draftId) {
        return [...runs.values()].filter((run) => run.source_draft_id === draftId).map(summarizeRun).reverse();
    },

    async selectProjectStyleDraftV1Variant({ runId, passId, variantId }) {
        const run = runs.get(runId);
        const pass = run?.passes.find((item) => item.id === passId);
        if (!run || !pass) throw new Error("Étape de démonstration introuvable.");
        const selectedText = variantId === "original"
            ? pass.input_text ?? run.current_text
            : pass.variants.find((variant) => variant.id === variantId)?.text;
        if (!selectedText) throw new Error("Variation de démonstration introuvable.");
        pass.selected_variant_id = variantId;
        pass.selected_text = selectedText;
        pass.status = "completed";
        run.current_text = selectedText;
        run.current_pass_index += 1;
        if (run.current_pass_index >= run.selected_axes.length) {
            run.status = "completed";
        } else {
            const index = run.current_pass_index;
            const next = run.passes[index];
            run.passes[index] = makePass(run.id, next.axis, index, selectedText, true);
            run.status = "awaiting_selection";
        }
        run.updated_at = new Date().toISOString();
        return run;
    },

    async retryProjectStyleDraftV1(_projectId, runId) {
        const run = runs.get(runId);
        if (!run) throw new Error("Session de démonstration introuvable.");
        return run;
    },
};
