import { createHash } from "node:crypto";
import { z } from "zod";
import type { StyleAxis } from "./projects.stylePrompts";

const observationSchema = z.object({
  dimension: z.string().max(120).nullable(),
  fact: z.string().min(1).max(2_000),
  exact_excerpts: z.array(z.string().min(1).max(400)).min(1).max(8),
  plausible_effect: z.string().max(2_000),
  conditions: z.array(z.string().max(500)).max(12),
  counterexamples: z.array(z.string().max(500)).max(12),
  confidence: z.enum(["low", "medium", "high"]),
  limitations: z.array(z.string().max(500)).max(12),
}).strict();

const modelOutputSchema = z.object({
  summary: z.string().max(5_000),
  observations: z.array(observationSchema).max(80),
  limitations: z.array(z.string().max(500)).max(30),
}).strict();

export type VerifiedStyleAnalysis = {
  summary: string;
  limitations: string[];
  observations: Array<{
    observation_id: string;
    dimension: string | null;
    fact: string;
    exact_excerpts: Array<{
      quote: string;
      document_id: string;
      document_version_id: string;
      offset_unit: "unicode_codepoint";
      offsets: Array<{ start_char: number; end_char: number }>;
      offsets_truncated: boolean;
    }>;
    plausible_effect: string;
    conditions: string[];
    counterexamples: string[];
    confidence: "low" | "medium" | "high";
    limitations: string[];
  }>;
};

type ParseContext = {
  documentId: string;
  documentVersionId: string;
  axis: StyleAxis;
  repetition: number;
};

export type StyleAnalysisParseResult =
  | { status: "valid"; parsed: VerifiedStyleAnalysis }
  | { status: "invalid"; errorCode: "invalid_json" | "invalid_schema" | "unverified_excerpt" };

const MAX_OFFSETS_PER_EXCERPT = 100;
const STYLEPRISM_DIMENSIONS = new Set([
  "L1", "L2", "L3", "L4", "L5",
  "S1", "S2", "S3", "S4", "S5",
  "P1", "P2", "P3", "P4", "P5",
  "O1", "O2", "O3", "O4",
  "D1", "D2", "D3", "D4",
  "F1", "F2", "F3",
  "X1", "X2",
]);

function codePointOffset(text: string, utf16Offset: number): number {
  return Array.from(text.slice(0, utf16Offset)).length;
}

function findExactOffsets(source: string, quote: string): {
  offsets: Array<{ start_char: number; end_char: number }>;
  truncated: boolean;
} {
  const offsets: Array<{ start_char: number; end_char: number }> = [];
  let searchFrom = 0;
  while (searchFrom < source.length) {
    const utf16Start = source.indexOf(quote, searchFrom);
    if (utf16Start < 0) break;
    if (offsets.length === MAX_OFFSETS_PER_EXCERPT) return { offsets, truncated: true };
    const utf16End = utf16Start + quote.length;
    offsets.push({
      start_char: codePointOffset(source, utf16Start),
      end_char: codePointOffset(source, utf16End),
    });
    searchFrom = utf16Start + 1;
  }
  return { offsets, truncated: false };
}

export function parseAndVerifyStyleAnalysis(
  raw: string,
  source: string,
  context: ParseContext,
): StyleAnalysisParseResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { status: "invalid", errorCode: "invalid_json" };
  }
  const validated = modelOutputSchema.safeParse(decoded);
  if (!validated.success) return { status: "invalid", errorCode: "invalid_schema" };
  if (validated.data.observations.some((item) => context.axis === "styleprism"
    ? item.dimension !== null && !STYLEPRISM_DIMENSIONS.has(item.dimension)
    : item.dimension !== null)) {
    return { status: "invalid", errorCode: "invalid_schema" };
  }

  const observations: VerifiedStyleAnalysis["observations"] = [];
  for (const [index, item] of validated.data.observations.entries()) {
    const exactExcerpts = item.exact_excerpts.map((quote) => {
      const matches = findExactOffsets(source, quote);
      return {
        quote,
        document_id: context.documentId,
        document_version_id: context.documentVersionId,
        offset_unit: "unicode_codepoint" as const,
        offsets: matches.offsets,
        offsets_truncated: matches.truncated,
      };
    });
    if (exactExcerpts.some((excerpt) => excerpt.offsets.length === 0)) {
      return { status: "invalid", errorCode: "unverified_excerpt" };
    }
    const stableIdentity = JSON.stringify({
      documentVersionId: context.documentVersionId,
      axis: context.axis,
      repetition: context.repetition,
      index,
      fact: item.fact,
      excerpts: item.exact_excerpts,
    });
    observations.push({
      observation_id: `obs_${createHash("sha256").update(stableIdentity).digest("hex").slice(0, 24)}`,
      dimension: item.dimension,
      fact: item.fact,
      exact_excerpts: exactExcerpts,
      plausible_effect: item.plausible_effect,
      conditions: item.conditions,
      counterexamples: item.counterexamples,
      confidence: item.confidence,
      limitations: item.limitations,
    });
  }
  return {
    status: "valid",
    parsed: {
      summary: validated.data.summary,
      observations,
      limitations: validated.data.limitations,
    },
  };
}
