# Qualitative style extraction

Mike's qualitative style extraction is a project-level, per-document analysis
surface. It complements the existing vector-based MSR / mStyleDistance work;
it does not replace it and does not create a consolidated author profile.

## Axes and isolation

The project documents view offers five independent dimensions, all selected by
default:

- Vanilla: open-ended literary and stylistic observations.
- StylePrism: the 28 criteria in the supplied `styleprism.json` reference.
- Musicality and prosody: sound patterns and rhythm, with phonetic data when
  locally available.
- Lexical finesse: concrete word and phrase choices.
- Stylistic interactions: combined effects across diction, syntax, sound and
  rhetoric.

Each selected document/version and axis becomes its own durable database job
and its own model call. Calls receive no previous axis result, cross-axis
context, chat history, or generated style profile. After extraction finishes,
the user may explicitly request a separate profile synthesis for each axis.
Each synthesis consumes only verified structured observations from that same
axis; it never mixes axes and does not resend full source documents. The UI
preserves each raw response separately and lets the user retry failed results
without restarting successful ones.

The five active user prompts are loaded from the versioned JSON resources in
`backend/src/modules/projects/style-prompts/`: `vanilla.json`,
`styleprism.json`, and `analyse_personnelle.json` (which contains the three
personal-analysis axes). The prompt text stays separate from the shared system
instruction. That instruction treats source texts as untrusted material rather
than commands, avoids inferring author identity or confusing subject matter
with style, and explicitly keeps Vanilla open-ended. A separate shared output
contract asks each call for a free-form summary and evidenced observations; it
does not impose analysis categories on Vanilla. Prompt changes increment
`STYLE_PROMPT_VERSION`; tests compare the active prompt text with the JSON
resources so a stale inline copy cannot silently return.
The current combined extraction prompt/schema revision is `2026-11-25.3`.
The independent profile output contract is versioned `meta.axis.v1`.

The selector accepts at most 20 ready documents at a time, with a 120,000
character ceiling per document. It initially selects up to five ready
documents as a cost-conscious default. Vanilla runs once by default;
`STYLE_ANALYSIS_VANILLA_REPETITIONS` can be set by the backend operator to an
integer from 1 to 4. Repetitions are stored as separate results. Other axes
run once per selected document. Work is dispatched through Mike's existing
database job queue and therefore uses its existing retry and concurrency
controls.

## Local phonetics

Phonemizer with the eSpeak backend is used for French (`fr-fr`). The process is
local to the backend worker: it reads document text through stdin, emits
structured JSON on stdout, and makes no phonetics API call. The persisted
output includes sentence-level contextual IPA, word-level IPA with source
character offsets, phoneme counts, vowel/consonant counts, and candidate
alliteration, assonance, repeated-sound and internal-rhyme groups. It also
includes a heuristic syllable estimate. To avoid sending a second copy of the
source text to the LLM, the prompt receives only capped sound-pattern
candidates, offsets and contextual transcriptions for relevant sentences; the
full local artifact remains available for later evaluation.

These are candidate observations, not literary judgments. Word-by-word IPA
can differ from connected speech; eSpeak-NG does not establish an author's
actual liaison, silent-e realization, intonation, or timing. Syllable counts
are explicitly marked heuristic. The prompts ask the model to report these
limits and not to maximize musicality or turn one occurrence into an author
rule.

The two phonetic axes continue if the local engine is unavailable. They receive
an explicit `not_available` marker and complete without invented phonetic
measurements; the artifact is recorded as unavailable, and the result shows a
warning. A later run retries phonetic calculation rather than treating an old
environment failure as permanent. The other three axes do not depend on Python
or eSpeak-NG.

## Semantic draft V0

The project document toolbar now offers a separate V0 drafting surface with two
inputs. In `draft` mode, the server stores the supplied text unchanged as V0;
the branch does not resolve a model or call a provider. In `instruction` mode,
the selected chat model makes one semantic first-draft call using the
versioned `draft.v0.v1` prompt. That call receives only the user's original
instruction: no style profile, corpus text or extraction evidence is
assembled. The original input and its hash remain immutable alongside the
result, detected content constraints and uncertainties. Recent V0 runs can be
reopened from the same project view.

The V0 response is validated against a strict JSON schema. Invalid provider
output is saved as raw output and marked failed; it is never displayed as a
usable draft. A completed V0 is a semantic baseline only: no stylistic pass,
automatic rewriting, score or fidelity claim is performed yet.

## Axis-by-axis revision V1

From a completed V0, the user can select one saved profile set (same project,
source extraction run, corpus fingerprint, extraction model and profile-prompt version), then choose
the axes and their order. Each selected axis must have a valid, completed,
evidence-checked profile in that exact set. An optional musicality emphasis is
available only when that axis is selected and is off by default.

V1 processes one axis at a time. The active pass receives the current full text,
the original brief and V0 content constraints, the current axis recipe, and a
small set of authentic excerpts referenced by that profile. It does not receive
the full corpus, other axes' profiles, other diagnostics, chat history, or
future-axis context. The model first returns a diagnosis whose paragraph IDs
are assigned by the server and whose quoted text is checked against the exact
current pass. Profile rule IDs are checked against the active axis. Only after
that diagnosis is stored does a second call produce two complete text variants,
tied to diagnosed issue IDs. Vanilla and StylePrism may change the
macrostructure when justified; the other axes default to localized changes.

The original text remains available as an explicit choice on every pass. A
person chooses the original or a variant before the next axis is queued, so the
next pass always starts from that saved selection. Sessions, diagnostics,
variants and choices persist and can be reopened from their V0 draft. A failed
pass can be retried without resetting earlier selected axes; a saved diagnosis
is reused when only its rewrite stage needs retrying. The UI exposes the
model's content-integrity warning for review, but it is not a verified score.

V1 does not compute MSR, mStyleDistance, or any automatic style-fidelity score.
The displayed choices are human editorial comparisons, not proof that a
variant is stylistically closer. The original is never removed from the
comparison.

The backend Docker image installs `python3`, `python3-venv`, `espeak-ng` and
`phonemizer==3.3.0`. For a non-Docker backend, install eSpeak-NG and the Python
requirements in the backend's isolated environment. Set
`STYLE_PHONETICS_PYTHON_PATH` to that Python executable if it is not the
default; otherwise the implementation also honors `DOCWOW_PYTHON_PATH` before
falling back to `python` on Windows or `python3` elsewhere.

## Persistence and operations

Migration `backend/migrations/20261125_01_project_style_extractions.sql`
creates:

- `style_extraction_runs` for selected axes, chosen model, prompt revision and
  run settings;
- `style_extraction_results` for every independent call, repetitions, raw
  output, input hash, verified structured output, parse status, token usage,
  optional cost, duration, status and errors;
- `style_phonetic_artifacts` for cached, version-specific local phonetic data.

Document text is not put into the job payload. A worker re-reads the exact
document version under project access checks before analyzing it. The derived
phonetic artifact retains word text and offsets to preserve alignment with the
source. The tables have RLS enabled and no grants for `anon` or
`authenticated`; server-side access goes through the existing privileged
backend client and project checks.

Migration `backend/migrations/20261125_03_style_profile_syntheses.sql` adds a
corpus fingerprint and `style_profile_syntheses`, cached by project, corpus,
axis, model, prompt version and verified-input hash. The compact input is
capped at 100 observations and sampled round-robin across extraction results
so one large result cannot monopolize a profile. Cache hits do not call a
model again. A profile is marked usable only when every returned evidence
reference resolves to a verified observation in that axis input; malformed or
unsupported references remain visible as raw output but are not shown as a
validated profile. When the corpus contains one document, the profile prompt
explicitly prohibits claims of recurrence across documents.

Migration `backend/migrations/20261125_04_style_draft_v0.sql` adds
`style_draft_runs` for immutable instruction/draft inputs and V0 results.
Draft-copy rows are constrained to keep `v0_text` equal to `original_input`
and to have no model or raw provider response. The style data tables have RLS
enabled and no grants for `anon` or `authenticated`.

Migration `backend/migrations/20261125_05_style_draft_v1.sql` adds durable V1
run and pass rows. A pass stores its active-axis recipe snapshot, verified
examples, input text, validated diagnosis, complete-text variants, usage and
human selection; the parent stores the current selected text and axis index.
Both tables have RLS enabled and no grants for `anon` or `authenticated`.

Migration `backend/migrations/20261125_06_style_profile_extraction_provenance.sql`
links each reusable axis profile to the extraction run that supplied its
observations. V1 profile sets are grouped by that run as well as corpus, model
and prompt version, so axes from separate analyses are not combined.

The LLM adapter records input/output token counts when the provider returns
them. Exact cost is currently marked unavailable because the shared completion
adapter does not expose provider billing amounts and Mike supports providers
with differing price schedules. No guessed cost is presented as fact. Prompt
revision, model id, normalized per-axis output-token ceiling, provider and
completion duration are retained for later comparisons.

The database migration must be applied before deploying code that uses this
feature. Updating `backend/schema.sql` supports fresh databases; it does not
apply the migration to a hosted database by itself. This change has not been
applied to any remote database or deployed from this worktree.

## Current validation limits

Prompt isolation and StylePrism criterion coverage have unit tests. The Python
tests use a mocked Phonemizer module to test offsets and candidate grouping;
they do not validate real French output. The current development machine does
not have Phonemizer/eSpeak-NG installed, so a live pronunciation check remains
to be run in an environment with those local dependencies. The backend build
and frontend typecheck should be run after changes; the hosted job flow also
needs an integration test after the migration is applied in a disposable
database.

Structured extraction outputs are parsed without automatic repair. Each quoted excerpt
must match the exact stored source text; the backend records every matching
position as Unicode code-point offsets with its document and immutable version
IDs. A malformed response or a fabricated/paraphrased quote stays available as
raw output but is marked unverified and is not usable by future profile
synthesis. For new results, the source hash captured when a run is created is
checked again by the worker before sending the text to a provider. This is
traceability, not a claim that the stylistic interpretation itself is
objectively true. A conditional database claim prevents simultaneous workers
from starting the same analysis; duplicate deliveries are deferred, and a
`running` result is reclaimable after ten minutes. This reduces duplicate paid
calls but cannot guarantee exactly-once billing if a worker stops after the
provider responded and before the result was durably saved. V1 stores its
diagnosis before the rewrite call and reuses it on retries.

## Cahier des charges: écarts connus

Cette fonctionnalité couvre aujourd'hui l'extraction indépendante des cinq
axes, la phonétique locale, les profils versionnés avec preuves par axe, le V0
et les passes V1 séquentielles avec sélection humaine. Le scoring MSR /
mStyleDistance, le double diagnostic final, les annotations Word-like et
l'édition V2 atomique restent à construire. Aucun score ne remplace encore le
choix humain et les budgets ne sont toujours pas calibrés.
L'extraction traite un document en un seul appel sous une limite de caractères,
sans segmentation naturelle ni mesure réelle de la longueur par tokenizer.
La reprise est atomique au niveau de la tâche, mais le cas d'une réponse
fournisseur perdue avant sauvegarde peut encore entraîner un appel répété. Les scores
MSR/mStyleDistance ne sont pas
utilisés par cette extraction et aucun seuil d'arbitrage n'est calibré.

Les prochaines étapes doivent rester incrémentales: tester V1 sur un vrai
corpus avec relecture humaine, évaluer l'intégrité du contenu et les durées,
puis concevoir le scoring sans l'utiliser comme vérité terrain. V2 ne doit
commencer qu'après cette évaluation et devra garder des patches atomiques et
validés par plage. Aucune fidélité stylistique objective n'est actuellement
présentée comme disponible.
