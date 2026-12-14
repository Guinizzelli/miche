import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkProjectAccess: vi.fn(),
  can: vi.fn(),
  resolveUserChatSelection: vi.fn(),
  getEffectiveApiKeys: vi.fn(),
  completeTextWithUsage: vi.fn(),
  enqueueDbJob: vi.fn(),
}));

vi.mock("../../lib/access", () => ({ checkProjectAccess: mocks.checkProjectAccess }));
vi.mock("../../lib/permissions", () => ({ can: mocks.can }));
vi.mock("../user/user.service", () => ({ resolveUserChatSelection: mocks.resolveUserChatSelection }));
vi.mock("../../lib/providerCredentials", () => ({ getEffectiveApiKeys: mocks.getEffectiveApiKeys }));
vi.mock("../../lib/llm", () => ({ completeTextWithUsage: mocks.completeTextWithUsage }));
vi.mock("../../lib/dbq/enqueue", () => ({ enqueueDbJob: mocks.enqueueDbJob }));

import type { Db, DbJob } from "../../lib/dbq/types";
import {
  createProjectStyleDraftV1,
  getProjectStyleDraftV1,
  handleStyleDraftV1Pass,
  selectProjectStyleDraftV1Variant,
} from "./projects.styleDraftsV1";
import { verifiedStyleProfileSchema } from "./projects.styleProfiles";

type Row = Record<string, unknown>;
type QueryResult = { data: unknown; error: null };

class MemoryQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private operation: "read" | "insert" | "update" = "read";
  private value: Row | Row[] = {};
  private orderBy: { key: string; ascending: boolean } | null = null;
  private maxRows: number | null = null;

  constructor(private readonly tables: Record<string, Row[]>, private readonly table: string) {}

  select() { return this; }
  eq(key: string, value: unknown) { this.filters.push((row) => row[key] === value); return this; }
  in(key: string, values: unknown[]) { this.filters.push((row) => values.includes(row[key])); return this; }
  is(key: string, value: unknown) { this.filters.push((row) => row[key] === value); return this; }
  not(key: string, operator: string, value: unknown) {
    if (operator === "eq") this.filters.push((row) => row[key] !== value);
    return this;
  }
  order(key: string, options: { ascending: boolean }) { this.orderBy = { key, ascending: options.ascending }; return this; }
  limit(count: number) { this.maxRows = count; return this; }
  insert(value: Row | Row[]) { this.operation = "insert"; this.value = value; return this; }
  update(value: Row) { this.operation = "update"; this.value = value; return this; }

  private execute(): QueryResult {
    const rows = this.tables[this.table] ?? (this.tables[this.table] = []);
    if (this.operation === "insert") {
      const inserted = (Array.isArray(this.value) ? this.value : [this.value]).map((row) => structuredClone(row));
      rows.push(...inserted);
      return { data: inserted, error: null };
    }
    const matched = rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.operation === "update") {
      for (const row of matched) Object.assign(row, structuredClone(this.value as Row));
      return { data: matched, error: null };
    }
    let result = [...matched];
    if (this.orderBy) {
      const { key, ascending } = this.orderBy;
      result.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1));
    }
    if (this.maxRows !== null) result = result.slice(0, this.maxRows);
    return { data: result, error: null };
  }

  maybeSingle(): QueryResult {
    const result = this.execute();
    return { ...result, data: Array.isArray(result.data) ? result.data[0] ?? null : result.data };
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

const projectId = "00000000-0000-4000-8000-000000000001";
const sourceDraftId = "00000000-0000-4000-8000-000000000002";
const extractionRunId = "00000000-0000-4000-8000-000000000010";
const userId = "user-1";

function diagnosis(quote: string) {
  return JSON.stringify({
    overall_assessment: "Une modification localisée est justifiée.",
    recommendation: "rewrite",
    issues: [{
      issue_id: "issue_1",
      span_id: "paragraph_1",
      quote,
      diagnosis: "Le passage peut être ajusté sur cet axe.",
      suggested_direction: "Préciser le rythme de la phrase.",
      related_rule_ids: [],
      priority: "medium",
    }],
    preserve: ["Le sens."],
  });
}

function variants(a: string, b: string) {
  return JSON.stringify({ variants: [
    { id: "variant_1", text: a, changes_issue_ids: ["issue_1"], rationale: "Option sobre.", content_integrity: "preserved" },
    { id: "variant_2", text: b, changes_issue_ids: ["issue_1"], rationale: "Option plus marquée.", content_integrity: "needs_review" },
  ] });
}

function completion(text: string) {
  return { text, usage: { inputTokens: 100, outputTokens: 30 } };
}

describe("V1 axis-by-axis service workflow", () => {
  let tables: Record<string, Row[]>;
  let db: Db;

  beforeEach(() => {
    vi.clearAllMocks();
    const corpusHash = "a".repeat(64);
    tables = {
      style_draft_runs: [{
        id: sourceDraftId,
        project_id: projectId,
        status: "completed",
        v0_text: "Une phrase originale.",
        original_input: "Rédige une note.",
        content_constraints: ["Conserver le sens."],
      }],
      style_profile_syntheses: ["vanilla", "musicalite"].map((axis, index) => ({
        id: `00000000-0000-4000-8000-00000000000${index + 3}`,
        project_id: projectId,
        extraction_run_id: extractionRunId,
        corpus_hash: corpusHash,
        model_id: "openai/gpt-5.4-mini",
        prompt_version: "meta.axis.v1",
        axis,
        status: "completed",
        parse_status: "valid",
        input_data: { sources: [{ observations: [{ observation_id: `obs_${axis}`, exact_excerpts: [] }] }] },
        parsed_result: { summary: `${axis} profile`, rules: [], contradictions: [], limitations: [], evidence_refs: [`obs_${axis}`] },
        created_at: `2026-11-25T10:0${index}:00.000Z`,
      })),
    };
    db = { from: (table: string) => new MemoryQuery(tables, table) } as unknown as Db;
    mocks.checkProjectAccess.mockResolvedValue({ ok: true, projectRole: "owner", project: { org_id: "org-1" } });
    mocks.can.mockReturnValue(true);
    mocks.resolveUserChatSelection.mockResolvedValue({ ok: true, selectedModel: "openai/gpt-5.4-mini" });
    mocks.getEffectiveApiKeys.mockResolvedValue({});
    mocks.enqueueDbJob.mockResolvedValue({ id: "job-1", deduped: false });
    const validProfile = verifiedStyleProfileSchema.safeParse({ summary: "vanilla profile", rules: [], contradictions: [], limitations: [], evidence_refs: ["obs_1"] });
    if (!validProfile.success) throw new Error(JSON.stringify(validProfile.error.issues));
  });

  it("persists each choice as the next axis input and never revisits earlier axes", async () => {
    mocks.completeTextWithUsage
      .mockResolvedValueOnce(completion(diagnosis("phrase originale")))
      .mockResolvedValueOnce(completion(variants("Une variante A.", "Une variante B.")))
      .mockResolvedValueOnce(completion(diagnosis("variante A")))
      .mockResolvedValueOnce(completion(variants("Texte final A.", "Texte final B.")));

    const created = await createProjectStyleDraftV1(db, {
      projectId,
      draftId: sourceDraftId,
      userId,
      profileCorpusHash: "a".repeat(64),
      profileModelId: "openai/gpt-5.4-mini",
      profilePromptVersion: "meta.axis.v1",
      profileExtractionRunId: extractionRunId,
      axes: ["vanilla", "musicalite"],
      emphasizeMusicality: false,
    });
    if (!created.ok) throw new Error(JSON.stringify(created));
    expect(created).toMatchObject({ ok: true, data: { status: "queued", selected_axes: ["vanilla", "musicalite"] } });
    const runId = created.data.id;
    const firstPass = created.data.passes[0];
    const job = (passId: string): DbJob => ({
      id: "job-1", kind: "style_draft_v1.pass", payload: { runId, passId }, status: "running",
      attempts: 1, max_attempts: 3, run_at: new Date().toISOString(), claimed_at: null,
      finished_at: null, last_error: null, dedupe_key: null, result: null, created_at: new Date().toISOString(),
    });

    await handleStyleDraftV1Pass(db, job(firstPass.id));
    const readyForChoice = await getProjectStyleDraftV1(db, { projectId, runId, userId });
    expect(readyForChoice).toMatchObject({ ok: true, data: { status: "awaiting_selection" } });
    if (!readyForChoice.ok) return;
    expect(readyForChoice.data.passes[0]).toMatchObject({ status: "awaiting_selection", variants: [{ id: "variant_1" }, { id: "variant_2" }] });
    expect(mocks.completeTextWithUsage).toHaveBeenCalledTimes(2);

    const selected = await selectProjectStyleDraftV1Variant(db, {
      projectId, runId, userId, passId: firstPass.id, variantId: "variant_1",
    });
    expect(selected).toMatchObject({ ok: true, data: { status: "queued", current_text: "Une variante A.", current_pass_index: 1 } });
    if (!selected.ok) return;
    const nextPass = selected.data.passes[1];
    expect(nextPass.input_text).toBe("Une variante A.");
    expect(mocks.enqueueDbJob).toHaveBeenCalledTimes(2);

    await handleStyleDraftV1Pass(db, job(nextPass.id));
    expect(mocks.completeTextWithUsage).toHaveBeenCalledTimes(4);
    expect(mocks.completeTextWithUsage.mock.calls[2][0].user).toContain("Une variante A.");
    const finished = await selectProjectStyleDraftV1Variant(db, {
      projectId, runId, userId, passId: nextPass.id, variantId: "original",
    });
    expect(finished).toMatchObject({ ok: true, data: { status: "completed", current_text: "Une variante A.", current_pass_index: 1 } });
  });
});
