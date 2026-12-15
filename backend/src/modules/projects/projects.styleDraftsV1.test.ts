import { describe, expect, it } from "vitest";
import { __styleDraftV1TestUtils } from "./projects.styleDraftsV1";

const validDiagnosis = {
  overall_assessment: "Un passage peut être resserré sur cet axe.",
  recommendation: "rewrite" as const,
  issues: [{
    issue_id: "issue_1",
    span_id: "paragraph_2",
    quote: "😀 citation exacte",
    diagnosis: "La formulation s’écarte de la règle retenue.",
    suggested_direction: "Alléger la répétition lexicale.",
    related_rule_ids: ["lex_1"],
    priority: "medium" as const,
  }],
  preserve: ["Le ton mesuré."],
};

describe("V1 sequential style revision contracts", () => {
  it("builds paragraph spans with stable Unicode-codepoint offsets", () => {
    const text = "😀 Début\n\n😀 citation exacte\nSuite.";
    const spans = __styleDraftV1TestUtils.buildParagraphSpans(text);
    expect(spans.map((span) => span.span_id)).toEqual(["paragraph_1", "paragraph_2"]);
    for (const span of spans) {
      expect(Array.from(text).slice(span.start_char, span.end_char).join("")).toBe(span.text);
    }
    expect(spans[1].text).toBe("😀 citation exacte\nSuite.");
  });

  it("accepts exact quotes only from server-assigned spans and known profile rules", () => {
    const spans = __styleDraftV1TestUtils.buildParagraphSpans("Intro.\n\n😀 citation exacte");
    expect(__styleDraftV1TestUtils.parseDiagnosis(JSON.stringify(validDiagnosis), spans, { rules: [{ id: "lex_1" }] }))
      .toMatchObject({ ok: true, value: { issues: [{ quote: "😀 citation exacte", span_id: "paragraph_2" }] } });
    expect(__styleDraftV1TestUtils.parseDiagnosis(JSON.stringify({
      ...validDiagnosis,
      issues: [{ ...validDiagnosis.issues[0], quote: "citation inventée" }],
    }), spans, { rules: [{ id: "lex_1" }] })).toEqual({ ok: false, code: "unverified_quote" });
    expect(__styleDraftV1TestUtils.parseDiagnosis(JSON.stringify({
      ...validDiagnosis,
      issues: [{ ...validDiagnosis.issues[0], related_rule_ids: ["other_axis_rule"] }],
    }), spans, { rules: [{ id: "lex_1" }] })).toEqual({ ok: false, code: "unknown_rule" });
  });

  it("requires two distinct rewrite variants tied only to diagnosed issues", () => {
    const variants = ["variant_1", "variant_2"].map((id) => ({
      id,
      text: `Révision ${id}.`,
      changes_issue_ids: ["issue_1"],
      rationale: "Révision localisée.",
      content_integrity: "preserved",
    }));
    expect(__styleDraftV1TestUtils.parseRewriteVariants(JSON.stringify({ variants }), validDiagnosis))
      .toMatchObject({ ok: true, value: [{ id: "variant_1" }, { id: "variant_2" }] });
    expect(__styleDraftV1TestUtils.parseRewriteVariants(JSON.stringify({
      variants: variants.map((item) => ({ ...item, changes_issue_ids: ["issue_99"] })),
    }), validDiagnosis)).toEqual({ ok: false, code: "unknown_issue" });
    expect(__styleDraftV1TestUtils.parseRewriteVariants(JSON.stringify({ variants: [variants[0]] }), validDiagnosis))
      .toEqual({ ok: false, code: "invalid_schema" });
  });

  it("uses one profile axis at a time and records the requested emphasis", () => {
    const prompt = __styleDraftV1TestUtils.rewritePrompt({
      axis: "musicalite",
      text: "Texte courant.",
      brief: "Une note courte.",
      contentConstraints: ["Conserver les faits."],
      recipe: { axis: "musicalite", rules: [{ id: "sound_1" }] },
      examples: [{ rule_id: "sound_1", observation_id: "obs_1", quote: "Un exemple authentique." }],
      diagnosis: validDiagnosis,
      emphasizeMusicality: true,
    });
    expect(prompt).toContain("Axe unique : musicalite");
    expect(prompt).toContain("renforcer un peu l’attention à la musicalité");
    expect(prompt).toContain("Un exemple authentique.");
    expect(prompt).not.toContain("styleprism");
  });

  it("only reclaims queued or stale passes and groups profile axes by corpus/model", () => {
    const now = Date.parse("2026-11-25T12:00:00.000Z");
    expect(__styleDraftV1TestUtils.passClaimAction("queued", null, now)).toBe("claim_queued");
    expect(__styleDraftV1TestUtils.passClaimAction("running", "2026-11-25T11:59:00.000Z", now)).toBe("defer");
    expect(__styleDraftV1TestUtils.passClaimAction("running", "2026-11-25T11:49:00.000Z", now)).toBe("claim_stale");
    expect(__styleDraftV1TestUtils.passClaimAction("awaiting_selection", null, now)).toBe("skip");
    expect(__styleDraftV1TestUtils.toProfileSet([
      { extraction_run_id: "run-a", corpus_hash: "a", model_id: "gpt-5.4-mini", prompt_version: "meta.axis.v1", axis: "vanilla", created_at: "2026-11-25T10:00:00.000Z" },
      { extraction_run_id: "run-a", corpus_hash: "a", model_id: "gpt-5.4-mini", prompt_version: "meta.axis.v1", axis: "musicalite", created_at: "2026-11-25T11:00:00.000Z" },
      { extraction_run_id: "run-b", corpus_hash: "b", model_id: "gpt-5.5", prompt_version: "meta.axis.v1", axis: "styleprism", created_at: "2026-11-25T09:00:00.000Z" },
    ])).toEqual([
      { extraction_run_id: "run-a", corpus_hash: "a", model_id: "gpt-5.4-mini", prompt_version: "meta.axis.v1", axes: ["vanilla", "musicalite"], latest_created_at: "2026-11-25T11:00:00.000Z" },
      { extraction_run_id: "run-b", corpus_hash: "b", model_id: "gpt-5.5", prompt_version: "meta.axis.v1", axes: ["styleprism"], latest_created_at: "2026-11-25T09:00:00.000Z" },
    ]);
  });
});
