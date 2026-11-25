import { describe, expect, it } from "vitest";
import {
  PHONETIC_AXES,
  STYLE_AXES,
  STYLE_PROMPT_VERSION,
  compactPhoneticPromptData,
  promptForStyleAxis,
} from "./projects.stylePrompts";

describe("qualitative style prompt isolation", () => {
  it("keeps five axes independent and inserts only the current document", () => {
    const source = "<texte>un document fictif</texte>";
    const phonetic = { sound_patterns: { patterns: ["mock"] } };
    expect(STYLE_AXES).toHaveLength(5);

    for (const axis of STYLE_AXES) {
      const prompt = promptForStyleAxis(axis, source, phonetic);
      expect(prompt).toContain(source);
      expect(prompt).not.toContain("résultat précédent");
      expect(prompt).not.toContain("{{text}}");
      if (PHONETIC_AXES.has(axis)) expect(prompt).toContain('"sound_patterns"');
      else expect(prompt).not.toContain('"sound_patterns"');
    }
  });

  it("keeps all 28 StylePrism dimensions and the source prompt revision", () => {
    const prompt = promptForStyleAxis("styleprism", "texte de test");
    const dimensions = prompt.match(/(?:L|S|P|O|D|F|X)\d —/g) ?? [];
    expect(dimensions).toHaveLength(28);
    expect(STYLE_PROMPT_VERSION).toBe("2026-11-25.1");
  });

  it("marks unavailable phonetics instead of asking the model to infer measurements", () => {
    const prompt = promptForStyleAxis("musicalite", "texte de test");
    expect(prompt).toContain('"status":"not_available"');
    expect(prompt).toContain("do not infer measured phonetic patterns");
  });

  it("sends phonetic candidates and offsets without duplicating source words", () => {
    const compact = compactPhoneticPromptData({
      engine: "phonemizer/espeak-ng",
      language: "fr-fr",
      status: "ready",
      summary: { word_count: 2 },
      sentences: [{
        sentence_index: 0,
        start_char: 0,
        end_char: 12,
        contextual_ipa: "sɔ̃ sɔ̃",
        words: [{ word_index: 0 }, { word_index: 1 }],
        estimated_syllable_count: 2,
        syllable_estimate_is_heuristic: true,
      }],
      sound_patterns: { patterns: [{
        kind: "assonance",
        phonemes: "ɔ̃",
        occurrences: [
          { word_index: 0, start_char: 0, end_char: 3 },
          { word_index: 1, start_char: 4, end_char: 7 },
        ],
      }] },
      limitations: ["mechanical candidate"],
    });
    const serialized = JSON.stringify(compact);
    expect(serialized).toContain("contextual_ipa");
    expect(serialized).toContain("start_char");
    expect(serialized).not.toContain('"text"');
    expect(serialized).not.toContain('"ipa":"sɔ̃"');
  });
});
