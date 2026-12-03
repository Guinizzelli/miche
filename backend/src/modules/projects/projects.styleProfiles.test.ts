import { describe, expect, it } from "vitest";
import { __styleProfileTestUtils, STYLE_PROFILE_PROMPT_VERSION } from "./projects.styleProfiles";

const profile = {
  summary: "Profil limité à l’axe lexical.",
  rules: [{
    id: "rule_1",
    instruction: "Privilégier les verbes précis.",
    conditions: [],
    intensity: "medium",
    exceptions: [],
    confidence: "medium",
    evidence_refs: ["obs_valid"],
    scope: "Dans les passages descriptifs observés.",
  }],
  contradictions: [],
  limitations: [],
  evidence_refs: ["obs_valid"],
};

describe("axis style profile synthesis", () => {
  it("uses the versioned meta axis prompt contract", () => {
    expect(STYLE_PROFILE_PROMPT_VERSION).toBe("meta.axis.v1");
    const inputHash = __styleProfileTestUtils.styleProfileInputHash;
    const rows = [{
      axis: "vanilla",
      status: "completed",
      parse_status: "valid",
      parsed_result: {
        summary: "Résumé.", limitations: [],
        observations: [{ observation_id: "obs_1", fact: "Constat", exact_excerpts: [] }],
      },
      document_version_id: "version-a",
      repetition: 1,
    }];
    expect(inputHash("vanilla", rows, "gpt-5.4-mini")).toBe(inputHash("vanilla", rows, "gpt-5.4-mini"));
    expect(inputHash("vanilla", rows, "gpt-5.5")).not.toBe(inputHash("vanilla", rows, "gpt-5.4-mini"));
  });

  it("accepts only references to observations included in this axis input", () => {
    expect(__styleProfileTestUtils.parseAndVerifyStyleProfile(JSON.stringify(profile), new Set(["obs_valid"])))
      .toMatchObject({ ok: true, parsed: { rules: [{ evidence_refs: ["obs_valid"] }] } });
    expect(__styleProfileTestUtils.parseAndVerifyStyleProfile(JSON.stringify({
      ...profile,
      rules: [{ ...profile.rules[0], evidence_refs: ["obs_other_axis"] }],
    }), new Set(["obs_valid"]))).toEqual({ ok: false, errorCode: "unknown_evidence_ref" });
  });

  it("rejects malformed outputs and duplicate rule identifiers", () => {
    expect(__styleProfileTestUtils.parseAndVerifyStyleProfile("not json", new Set(["obs_valid"])))
      .toEqual({ ok: false, errorCode: "invalid_json" });
    expect(__styleProfileTestUtils.parseAndVerifyStyleProfile(JSON.stringify({
      ...profile,
      rules: [profile.rules[0], profile.rules[0]],
    }), new Set(["obs_valid"]))).toEqual({ ok: false, errorCode: "invalid_schema" });
  });

  it("forbids corpus-wide recurrence claims when the input has one document", () => {
    const prompt = __styleProfileTestUtils.profilePrompt({
      schema: "meta.axis.input.v1",
      axis: "finesse_lexicale",
      document_count: 1,
      verified_extraction_count: 1,
      sources: [],
    });
    expect(prompt).toContain("une seule version de document");
    expect(prompt).toContain("N’affirme aucune habitude récurrente");
    expect(prompt).toContain("finesse_lexicale");
    expect(prompt).toContain("nuances, connotations, collocations");
    expect(prompt).not.toContain("version-b");
  });

  it("keeps profile inputs axis-specific and bounds their evidence fairly", () => {
    const makeParsed = (prefix: string) => ({
      summary: "Résumé.",
      limitations: [],
      observations: Array.from({ length: 110 }, (_, index) => ({
        observation_id: `${prefix}_${index}`,
        fact: `Constat ${index}`,
        exact_excerpts: [{ quote: "citation", document_id: "doc", document_version_id: "version", offsets: [], offset_unit: "unicode_codepoint", offsets_truncated: false }],
      })),
    });
    const input = __styleProfileTestUtils.buildProfileInput("vanilla", [
      { axis: "vanilla", status: "completed", parse_status: "valid", parsed_result: makeParsed("a"), document_version_id: "version-a", repetition: 1 },
      { axis: "vanilla", status: "completed", parse_status: "valid", parsed_result: makeParsed("b"), document_version_id: "version-b", repetition: 1 },
      { axis: "styleprism", status: "completed", parse_status: "valid", parsed_result: makeParsed("cross_axis"), document_version_id: "version-c", repetition: 1 },
    ]);

    expect(input?.axis).toBe("vanilla");
    expect(input?.sources).toHaveLength(2);
    expect(input?.sources.map((source) => source.observations.length)).toEqual([50, 50]);
    expect(input?.sources[0].observations[0]).toHaveProperty("observation_id", "a_0");
    expect(input?.sources[1].observations[0]).toHaveProperty("observation_id", "b_0");
    expect(JSON.stringify(input)).not.toContain("cross_axis");
    expect(input?.sources[0].observations[0]).not.toHaveProperty("document_id");
  });

  it("defers duplicate active jobs and only reclaims stale profile work", () => {
    const now = Date.parse("2026-11-25T12:00:00.000Z");
    expect(__styleProfileTestUtils.profileClaimAction("queued", null, now)).toBe("claim_queued");
    expect(__styleProfileTestUtils.profileClaimAction("running", "2026-11-25T11:59:00.000Z", now)).toBe("defer");
    expect(__styleProfileTestUtils.profileClaimAction("running", "2026-11-25T11:49:00.000Z", now)).toBe("claim_stale");
    expect(__styleProfileTestUtils.profileClaimAction("completed", null, now)).toBe("skip");
  });
});
