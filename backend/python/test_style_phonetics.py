"""Tests for phonetic alignment and sound-pattern reporting without eSpeak."""

import sys
import types
import unittest
from unittest.mock import patch

import style_phonetics


class PhoneticStructureTests(unittest.TestCase):
    def test_ipa_length_and_tie_marks_are_modifiers_not_extra_phonemes(self):
        self.assertEqual(style_phonetics.ipa_units("ɑːt͡s"), ["ɑː", "t͡s"])
        self.assertEqual(style_phonetics.ipa_units("ː"), [])
        self.assertFalse(style_phonetics.is_vowel("ː"))
        self.assertTrue(style_phonetics.is_vowel("ɑː"))

    def test_maps_word_positions_to_the_original_text(self):
        fake = types.SimpleNamespace(
            phonemize=lambda lines, **_kwargs: ["bɔ̃ʒuʁ" for _ in lines]
        )
        with patch.dict(sys.modules, {"phonemizer": fake}):
            result = style_phonetics.analyze("Bonjour, bonjour.")

        words = result["sentences"][0]["words"]
        self.assertEqual([word["text"] for word in words], ["Bonjour", "bonjour"])
        self.assertEqual("Bonjour, bonjour."[words[0]["start_char"]:words[0]["end_char"]], "Bonjour")
        self.assertEqual("Bonjour, bonjour."[words[1]["start_char"]:words[1]["end_char"]], "bonjour")

    def test_reports_recurrence_candidates_as_mechanical_not_literary_facts(self):
        fake = types.SimpleNamespace(
            phonemize=lambda lines, **_kwargs: ["sɔ̃" for _ in lines]
        )
        with patch.dict(sys.modules, {"phonemizer": fake}):
            result = style_phonetics.analyze("Son son sombre.")

        kinds = {row["kind"] for row in result["sound_patterns"]["patterns"]}
        self.assertIn("assonance", kinds)
        self.assertIn("internal_rhyme", kinds)
        self.assertTrue(any("mechanical observations" in item for item in result["limitations"]))


if __name__ == "__main__":
    unittest.main()
