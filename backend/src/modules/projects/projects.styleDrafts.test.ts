import { describe, expect, it } from "vitest";
import { __styleDraftTestUtils, STYLE_DRAFT_PROMPT_VERSION } from "./projects.styleDrafts";

describe("semantic draft V0", () => {
  it("preserves an existing draft exactly, including whitespace and line endings", () => {
    const source = "  Première ligne.\r\n\r\n😀 dernière ligne.  ";
    expect(__styleDraftTestUtils.preserveDraftV0(source)).toBe(source);
  });

  it("uses a single semantic prompt without profile or corpus context", () => {
    const prompt = __styleDraftTestUtils.buildDraftV0Prompt("Rédige une lettre courte.");
    expect(prompt).toContain("Rédige une lettre courte.");
    expect(prompt).toContain("Ne crée pas de faits");
    expect(prompt).toContain("Ne fournis pas de recette stylistique, d’extraits de corpus");
    expect(STYLE_DRAFT_PROMPT_VERSION).toBe("draft.v0.v1");
  });

  it("accepts only the strict V0 output contract", () => {
    expect(__styleDraftTestUtils.parseDraftV0Output(JSON.stringify({
      text: "Premier jet.",
      content_constraints: ["format court"],
      uncertainties: [],
    }))).toMatchObject({ ok: true, value: { text: "Premier jet.", content_constraints: ["format court"] } });
    expect(__styleDraftTestUtils.parseDraftV0Output("```json\n{}\n```"))
      .toEqual({ ok: false, errorCode: "invalid_json" });
    expect(__styleDraftTestUtils.parseDraftV0Output(JSON.stringify({ text: "ok", content_constraints: [], uncertainties: [], extra: true })))
      .toEqual({ ok: false, errorCode: "invalid_schema" });
  });
});
