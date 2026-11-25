import { describe, expect, it } from "vitest";
import { parseAndVerifyStyleAnalysis } from "./projects.styleAnalysis";

const context = {
  resultId: "result-1",
  documentId: "document-1",
  documentVersionId: "version-1",
  axis: "vanilla" as const,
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
