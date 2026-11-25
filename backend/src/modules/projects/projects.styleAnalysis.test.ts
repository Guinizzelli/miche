import { describe, expect, it } from "vitest";
import { parseAndVerifyStyleAnalysis } from "./projects.styleAnalysis";

const context = {
  documentId: "document-1",
  documentVersionId: "version-1",
  axis: "vanilla" as const,
  repetition: 1,
};

function output(excerpt: string) {
  return JSON.stringify({
    summary: "Observation de test.",
    observations: [{
      dimension: null,
      fact: "Le texte emploie une image concrète.",
      exact_excerpts: [excerpt],
      plausible_effect: "Effet possible.",
      conditions: [],
      counterexamples: [],
      confidence: "medium",
      limitations: [],
    }],
    limitations: [],
  });
}

describe("structured style evidence", () => {
  it("accepts exact excerpts and maps offsets to Unicode code points", () => {
    const source = "😀 Bonjour, déjà.";
    const parsed = parseAndVerifyStyleAnalysis(output("déjà"), source, context);

    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") return;
    expect(parsed.parsed.observations[0].exact_excerpts[0]).toMatchObject({
      quote: "déjà",
      document_id: "document-1",
      document_version_id: "version-1",
      offset_unit: "unicode_codepoint",
      offsets: [{ start_char: 11, end_char: 15 }],
      offsets_truncated: false,
    });
  });

  it("keeps repeated exact excerpts traceable to every matching position", () => {
    const parsed = parseAndVerifyStyleAnalysis(output("écho"), "écho puis écho", context);

    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") return;
    expect(parsed.parsed.observations[0].exact_excerpts[0].offsets).toEqual([
      { start_char: 0, end_char: 4 },
      { start_char: 10, end_char: 14 },
    ]);
  });

  it("creates stable evidence identifiers for the same immutable input", () => {
    const first = parseAndVerifyStyleAnalysis(output("déjà"), "déjà", context);
    const second = parseAndVerifyStyleAnalysis(output("déjà"), "déjà", { ...context, documentId: "renamed-document" });

    expect(first.status).toBe("valid");
    expect(second.status).toBe("valid");
    if (first.status !== "valid" || second.status !== "valid") return;
    expect(first.parsed.observations[0].observation_id).toBe(second.parsed.observations[0].observation_id);
    expect(first.parsed.observations[0].observation_id).toMatch(/^obs_[a-f0-9]{24}$/);
    const repeated = parseAndVerifyStyleAnalysis(output("déjà"), "déjà", { ...context, repetition: 2 });
    expect(repeated.status).toBe("valid");
    if (repeated.status === "valid") {
      expect(repeated.parsed.observations[0].observation_id).not.toBe(first.parsed.observations[0].observation_id);
    }
  });

  it("bounds offset storage for a highly repetitive excerpt", () => {
    const parsed = parseAndVerifyStyleAnalysis(output("x"), "x".repeat(101), context);

    expect(parsed.status).toBe("valid");
    if (parsed.status !== "valid") return;
    expect(parsed.parsed.observations[0].exact_excerpts[0].offsets).toHaveLength(100);
    expect(parsed.parsed.observations[0].exact_excerpts[0].offsets_truncated).toBe(true);
  });

  it("does not mark paraphrased or fabricated quotes as verified", () => {
    expect(parseAndVerifyStyleAnalysis(output("citation inventée"), "texte source", context))
      .toEqual({ status: "invalid", errorCode: "unverified_excerpt" });
  });

  it("rejects a StylePrism observation with an unknown or cross-axis dimension", () => {
    const outputWithDimension = JSON.stringify({
      summary: "Observation de test.",
      observations: [{
        dimension: "L99",
        fact: "Constat.",
        exact_excerpts: ["texte"],
        plausible_effect: "",
        conditions: [],
        counterexamples: [],
        confidence: "low",
        limitations: [],
      }],
      limitations: [],
    });

    expect(parseAndVerifyStyleAnalysis(outputWithDimension, "texte", { ...context, axis: "styleprism" }))
      .toEqual({ status: "invalid", errorCode: "invalid_schema" });
    expect(parseAndVerifyStyleAnalysis(outputWithDimension, "texte", context))
      .toEqual({ status: "invalid", errorCode: "invalid_schema" });
  });

  it("preserves malformed output as raw and reports a fixed parse category", () => {
    expect(parseAndVerifyStyleAnalysis("```json\n{}\n```", "texte source", context))
      .toEqual({ status: "invalid", errorCode: "invalid_json" });
    expect(parseAndVerifyStyleAnalysis(JSON.stringify({ summary: "ok", observations: [{ exact_excerpts: [] }] }), "texte source", context))
      .toEqual({ status: "invalid", errorCode: "invalid_schema" });
  });
});
