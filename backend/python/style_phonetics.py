"""Local, French eSpeak-NG phonetic observations for style analysis."""

from __future__ import annotations

import json
import re
import sys
import time
import unicodedata
from collections import defaultdict

VOWELS = set("ɑɐæɛœəɜɪɔɵɤoøʊuʌʏyaɒei")
SENTENCE_RE = re.compile(r"[^.!?…]+(?:[.!?…]+|$)", re.S)
WORD_RE = re.compile(r"[\wÀ-ÖØ-öø-ÿ]+(?:['’][\wÀ-ÖØ-öø-ÿ]+)*", re.UNICODE)


def ipa_units(value: str) -> list[str]:
    units: list[str] = []
    join_next = False
    for char in value:
        if char.isspace():
            join_next = False
        elif char in "ːˑ":
            if units:
                units[-1] += char
        elif char in "͜͡":
            if units:
                units[-1] += char
                join_next = True
        elif unicodedata.combining(char):
            if units:
                units[-1] += char
        elif join_next and units:
            units[-1] += char
            join_next = False
        else:
            units.append(char)
    return units


def is_vowel(unit: str) -> bool:
    base = "".join(char for char in unicodedata.normalize("NFD", unit) if not unicodedata.combining(char))
    return any(char in VOWELS for char in base)


def phonemize_many(lines: list[str]) -> list[str]:
    from phonemizer import phonemize

    return phonemize(
        lines,
        language="fr-fr",
        backend="espeak",
        strip=True,
        preserve_punctuation=False,
        with_stress=False,
        njobs=1,
    )


def collect_repetitions(words: list[dict]) -> dict:
    families: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for word in words:
        units = ipa_units(word["ipa"])
        if not units:
            continue
        consonants = []
        for unit in units:
            if is_vowel(unit):
                break
            consonants.append(unit)
        if consonants:
            families[("alliteration", "".join(consonants[:2]))].append(word)
        vowels = [unit for unit in units if is_vowel(unit)]
        if vowels:
            families[("assonance", vowels[-1])].append(word)
            vowel_index = max(i for i, unit in enumerate(units) if is_vowel(unit))
            families[("internal_rhyme", "".join(units[vowel_index:]))].append(word)
        if len(units) >= 2:
            families[("repeated_sound", "".join(units[:2]))].append(word)

    patterns = []
    for (kind, phonemes), occurrences in families.items():
        if len(occurrences) < 2:
            continue
        patterns.append({
            "kind": kind,
            "phonemes": phonemes,
            "occurrences": [
                {"word_index": item["word_index"], "start_char": item["start_char"], "end_char": item["end_char"]}
                for item in occurrences[:12]
            ],
        })
    return {"patterns": patterns[:250]}


def analyze(text: str) -> dict:
    started = time.perf_counter()
    chunks = list(SENTENCE_RE.finditer(text))
    sentence_words: list[list[dict]] = []
    all_tokens: list[dict] = []
    for sentence_index, match in enumerate(chunks):
        sentence = match.group(0)
        words = []
        for token_index, token in enumerate(WORD_RE.finditer(sentence)):
            start = match.start() + token.start()
            end = match.start() + token.end()
            item = {
                "word_index": len(all_tokens),
                "sentence_index": sentence_index,
                "start_char": start,
                "end_char": end,
                "text": token.group(0),
            }
            words.append(item)
            all_tokens.append(item)
        sentence_words.append(words)

    if not all_tokens:
        return {
            "engine": "phonemizer/espeak-ng",
            "language": "fr-fr",
            "status": "ready",
            "sentences": [],
            "summary": {"word_count": 0, "phoneme_count": 0, "vowel_count": 0, "consonant_count": 0},
            "sound_patterns": {"patterns": []},
            "limitations": ["No words were available for phonetic analysis."],
            "duration_ms": round((time.perf_counter() - started) * 1000),
        }

    token_ipa = phonemize_many([item["text"] for item in all_tokens])
    if isinstance(token_ipa, str):
        token_ipa = [token_ipa]
    if len(token_ipa) != len(all_tokens):
        raise RuntimeError("The phonemizer returned a different number of word rows.")
    for item, ipa in zip(all_tokens, token_ipa):
        item["ipa"] = ipa.strip()

    contextual_ipa_rows = phonemize_many([match.group(0) for match in chunks])
    if len(contextual_ipa_rows) != len(chunks):
        raise RuntimeError("The phonemizer returned a different number of sentence rows.")

    sentence_outputs = []
    for index, (match, contextual_ipa) in enumerate(zip(chunks, contextual_ipa_rows)):
        sentence = match.group(0)
        words = sentence_words[index]
        nuclei = []
        for item in words:
            units = ipa_units(item["ipa"])
            estimate = sum(1 for i, unit in enumerate(units) if is_vowel(unit) and (i == 0 or not is_vowel(units[i - 1])))
            nuclei.append(estimate)
        sentence_outputs.append({
            "sentence_index": index,
            "start_char": match.start(),
            "end_char": match.end(),
            "text": sentence,
            "contextual_ipa": contextual_ipa.strip(),
            "words": [
                {key: item[key] for key in ("word_index", "start_char", "end_char", "text", "ipa")}
                for item in words
            ],
            "estimated_syllable_count": sum(nuclei),
            "syllable_estimate_is_heuristic": True,
        })

    units = [unit for item in all_tokens for unit in ipa_units(item["ipa"])]
    vowel_count = sum(1 for unit in units if is_vowel(unit))
    phoneme_count = len(units)
    return {
        "engine": "phonemizer/espeak-ng",
        "language": "fr-fr",
        "status": "ready",
        "sentences": sentence_outputs,
        "summary": {
            "word_count": len(all_tokens),
            "phoneme_count": phoneme_count,
            "vowel_count": vowel_count,
            "consonant_count": phoneme_count - vowel_count,
        },
        "sound_patterns": collect_repetitions(all_tokens),
        "limitations": [
            "IPA and token-level pronunciations come from eSpeak-NG; word-by-word pronunciations can differ from connected speech.",
            "Alliteration, assonance and rhyme candidates are mechanical observations, not literary judgments.",
            "Syllable counts are heuristic. Written text cannot establish actual intonation, duration, liaison, or silent-e realization.",
        ],
        "duration_ms": round((time.perf_counter() - started) * 1000),
    }


def main() -> None:
    payload = json.load(sys.stdin)
    text = payload.get("text")
    if not isinstance(text, str):
        raise ValueError("Expected a JSON object with a text string.")
    print(json.dumps(analyze(text), ensure_ascii=False))


if __name__ == "__main__":
    main()
