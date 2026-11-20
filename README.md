# Michelle

Michelle is a work-in-progress fork/customization of the open-source Mike legal AI platform.

It is a document-centric legal AI workspace with assistant chat, project document management, tabular review, visual workflow/canvas runs, contract automation from DOCX templates, and project-scoped Typst notes for polished PDF note generation.

> Current status: active development in `Guinizzelli/miche`. Local development is
> supported today; hosted deployment scaffolding is in place and still needs
> its first live Vercel/Supabase verification.

## Repository Structure

- `frontend/` — Next.js application.
- `backend/` — Express API, Supabase access, model-provider calls, document processing, and workflow execution.
- `backend/schema.sql` — Supabase schema for fresh databases.
- `backend/migrations/` — versioned, idempotent schema updates applied by the hosted API startup.
- `backend/Dockerfile` and `vercel.json` — hosted Vercel build configuration.
- `launcher.bat` / `launcher.ps1` - single-window Windows launcher for backend/frontend start, stop, status, and logs.
- `start-dev.bat` - quick Windows launcher that opens backend and frontend in two separate terminals.

## Main Features

### Local Dev Launcher

- Single-window Windows launcher via `launcher.bat`.
- Start, restart, or stop the full local app from a compact main menu.
- Start the full local stack in one action: Docker engine, MinIO, backend, and frontend.
- `Stop tout` stops tracked services and also force-stops leftover processes
  still listening on Michelle's local app ports (`3000` and `3001`).
- Display current service status and local URLs.
- Refresh service status automatically after start/stop actions.
- Show recent stdout/stderr logs for each service.
- Secondary actions are grouped into `Logs` and `Docker / MinIO` submenus so the main menu stays readable.
- Check Docker status and try to start Docker in the background for local dependencies.
- Start/stop the local MinIO container used as S3-compatible object storage
  (`9000` API, `9001` console).
- Backend/frontend dev services are launched directly through local `tsx` and
  `next` binaries instead of an extra `npm run dev` process layer, which makes
  status/stop/restart behavior more reliable on Windows.
- Runtime PID files are stored in `.launcher/`.
- Service logs are stored in timestamped files under `logs/`.
- DOCX/token diagnostics are also written independently to
  `logs/docx-diagnostics-YYYY-MM-DD.log`, so router and token-budget checks
  remain visible even when a backend process was started outside the launcher.

### Legal Assistant

- General assistant chat.
- Project-scoped assistant chat.
- Document-aware answers with citation support.
- Generated and edited DOCX documents displayed as cards in chat.
- Authenticated document downloads from generated/edited cards.
- Model selector in the chat input.
- Model selector cost/benchmark hover popovers.
- French/English assistant system prompt mode.

### Projects and Documents

- Project folders.
- Document uploads.
- Document versioning.
- PDF/DOCX viewing.
- Project-level assistant context.
- Generated documents stored back into the document/version system.

### Project Notes with Typst

- Dedicated `Notes` tab inside each project.
- Generate polished legal notes from a free-form prompt, selected project documents, or both.
- Optional `Template Typst` selector for uploaded `.typ` documents; selected templates drive layout/style and are kept separate from legal source documents.
- V1 legal note templates:
  - `Mémo juridique`;
  - `Fiche de synthèse`;
  - `Chronologie / procédure`.
- AI-generated Typst source stored per note.
- Backend Typst compilation to PDF through `@myriaddreamin/typst-ts-node-compiler`.
- Editable Typst source panel with manual recompile.
- PDF preview inside the note detail view.
- Authenticated downloads for generated `.typ` source and PDF output.
- Notes are project-scoped objects, separate from regular uploaded/generated documents.
- Generated notes include a simple `Sources` section listing selected documents; V1 does not implement detailed legal citations inside the PDF.

### Tabular Review

- Table-based extraction workflows.
- Column prompts.
- Document rows.
- Review chat panel.
- Model preference for tabular extraction.
- MiniMax M2.7 and DeepSeek V4 Flash are available in the shared model picker.
- French UI wording updated from “tabulaire” to “tableau/tableaux”.

### Workflows

- Assistant workflows.
- Tabular workflows.
- Flow/canvas workflows.
- Workflow sharing and hidden workflows.
- Workflow runs with history and details.
- Full-result view for long outputs.
- Shared model picker with provider-key availability, cost, and benchmark hints.
- Flow/canvas prompt blocks can choose their own model; run execution uses the
  model stored on each prompt block instead of asking for one global model at
  launch time.

### Canvas / Flow Editor

- Visual workflow map.
- Steps: documents, selection, condition, switch, prompt, response.
- Visual-only annotations: movable notes and arrows stored in `flow_config` and ignored during execution.
- Branching with true/false condition routes.
- Multi-branch routing with `Switch` blocks and labeled case edges for 3+ options.
- Switch default targets are optional and only used when no case matches.
- Quick action to create a `Switch` from a multi-choice selection.
- Linked step creation with clearer menu actions:
  - add a linear step;
  - add a binary condition;
  - add a multi-choice switch;
  - add a final response;
  - connect to an existing block.
- No-doc mode for flows that do not require documents.
- Right-side block inspector inspired by node editors such as n8n.
- Inline card title/subtitle editing on the canvas.
- Block subtitle support.
- Custom block icon/color support.
- Disabled `Outil MCP` / legal-source action placeholder for future integrations.
- Pan/zoom canvas interaction.
- Movable annotation notes/arrows with simplified styling controls.
- Compact run-history area with full-history access.
- Safer route execution so condition/switch branches do not accidentally fall through.
- Final workflow output is streamed explicitly for reliable full-result display.
- Prompt blocks support per-block model selection in the inspector.
- Prompt cards show a small model tag when a dedicated model is configured.
- Canvas import supports a GPT-friendly JSON Blueprint format that compiles to
  internal `flow_config`.
- Blueprint prompts can write named variables and later prompts can assemble
  those variables into a final response variable.
- Pipelex Canvas can now be generated with a selected DOCX analysis template.
- DOCX analysis templates are stored as reusable objects: JSON output schema,
  template pipe instructions, and SafeDOCX render config.
- Built-in template presets are available for `Note avocat`, `Synthese client`,
  and `Tableau risques`.
- The Canvas creator includes a small template generator: prompt a template,
  iterate it, preview the rendered section model, then save it to the template
  library.
- When a Canvas has `docx_template_id`, Pipelex is instructed to produce a
  structured JSON final output. SafeDOCX renders from that JSON instead of
  converting free Markdown into a Word note.
- Canvas runs launched from either the Canvas UI or assistant chat reuse the
  stored template choice, so generated DOCX output stays consistent.
- HTML templates are now supported as a Canvas output mode:
  - templates are stored as project `.html` documents;
  - the Canvas stores `html_template_document_id`, `html_template_project_id`,
    and optional `html_template_zone_mapping`;
  - Pipelex produces structured JSON, and Mike fills the selected HTML template
    deterministically after the run;
  - HTML output is stored in the workflow run history and can be previewed,
    downloaded, and converted to PDF from the run UI.
- New neutral-zone HTML template mode:
  - Atelier templates can expose visual slots through
    `data-mike-zone-id="zone_1"` and `data-mike-zone-kind="title|text|html|table|list|aside|footer"`;
  - zones are visual/layout slots, not business concepts;
  - each Canvas maps those zones to legal/business roles such as title, facts,
    analysis, risks, clauses, questions, recommendations, or conclusion;
  - disabled zones are returned as `__MIKE_ZONE_UNUSED__` and removed by the
    deterministic renderer.
- HTML Canvas generation now uses two mandatory final Pipelex orchestrators:
  - `content_orchestrator` normalizes the legal substance into a rich
    template-independent JSON object;
  - `template_orchestrator` maps that JSON into the selected template zones or
    legacy template variables;
  - this keeps the template responsible for visual form and the workflow
    responsible for legal content.
- The Canvas toolbar includes:
  - `Modifier Pipelex` for natural-language edits to the saved `.mthds`;
  - `Optimiser les modèles API` to audit PipeLLM model choices and downgrade
    low-risk blocks from expensive defaults;
  - `Modifier template` for rewriting the Pipelex prompt with the active HTML
    template and zone mapping context.
- The HTML output configuration modal can auto-optimize zone mapping from the
  active workflow context and a screenshot of the visible template zones, then
  lets the user adjust or disable zones manually.
- Changing the active HTML template preserves existing per-pipe model choices
  where pipe names still match, so template iteration does not wipe model
  optimization work.
- Model optimization currently supports a compact OpenAI set:
  - `gpt-6-astra` for maximum capability;
  - `gpt-6.1-sol` for substantive legal reasoning;
  - `gpt-6.1-terra` for balanced synthesis;
  - `gpt-6-luna` for lower-cost extraction and formatting.
- Legacy model IDs saved in existing Canvas workflows are mapped to current
  equivalents when they run.

Database note for this V1:

- Fresh installs include `docx_analysis_templates` in `backend/schema.sql`.
- Existing Supabase databases need that table added before custom templates can
  be saved. The built-in system templates still load even if the table is absent.

### Atelier / HTML Templates

- Dedicated `Atelier` navigation tab for temporary document-template experiments.
- The Atelier can generate visual moodboards from a prompt, then use the chosen
  direction to generate HTML templates.
- Supported template output formats:
  - A4 document;
  - dashboard;
  - mind map;
  - landscape slide;
  - legal letter/courrier.
- A4 templates are generated as print-first HTML:
  - `@page { size: A4; margin: 18mm; }` owns the real PDF margins;
  - `.dw-document` or `.page` owns the screen preview frame and inner padding;
  - current enforced preview frame uses `width:210mm`, `min-height:297mm`, and
    `padding:18mm`;
  - print CSS resets `.dw-document` / `.page` to `width:auto`,
    `min-height:auto`, `margin:0`, and `padding:0`, so every PDF page keeps
    true page margins instead of only the first page;
  - generated A4 HTML is post-processed server-side so the A4 frame is applied
    even when the model returns a narrower web-like wrapper;
  - generated A4 templates also receive Docwow-compatible page metadata
    (`595.3pt x 841.9pt`, `51pt` margins);
  - the PDF converter no longer injects browser margins on top of the template;
  - rendered Canvas HTML receives a final A4 print-normalization guard, so older
    saved templates with `@page margin:0` are safer when exported to PDF;
  - broad table rows and large content wrappers are forced to allow page breaks,
    avoiding the huge blank-page effect caused by `page-break-inside: avoid`;
  - table zones that receive a complete `<table>` replace the original table
    element instead of producing invalid nested tables.
- The Atelier supports four creation modes:
  - image moodboard -> HTML template;
  - prompt-only -> HTML template;
  - existing HTML -> neutral Canvas template;
  - existing image -> HTML template.
- Image moodboard generation now has a strong exploration mode:
  - weak mode lets the style planner derive nearby visual directions;
  - strong mode forces materially different form families such as academic
    note, cabinet memo, two-column article, classic letter, modern letter,
    dashboard, slide, or mind map;
  - for user prompts such as `lettre`, `courrier`, `lettre de motivation`, or
    `cover letter`, generated moodboards stay in the letter/correspondence
    family instead of drifting back to legal-report/risk-table layouts.
- The Image -> HTML mode can:
  - upload an image file;
  - paste an image through a dedicated `Ctrl+V` paste zone, avoiding browser
    clipboard-read permission issues;
  - reconstruct a faithful HTML template from the image without injecting the
    moodboard prompt or default LaTeX style as hidden guidance.
- Image -> HTML reconstruction now treats the image as the source of truth:
  - it does not invent tables;
  - it does not add default `Risk table`, `Verdict`, `Clauses`, or
    `Recommendations` sections unless they are visible in the source image.
- Existing HTML can be processed through a technical pass that adds neutral
  Canvas zones without trying to decide legal meaning.
- Image-to-HTML reconstruction and Canvas-variable insertion are separate
  actions: first inspect and correct the reconstructed HTML, then add and review
  neutral Canvas zones. This avoids baking guessed legacy business variables
  into an image-derived template.
- The image-to-HTML flow accepts extra visual instructions and can temporarily
  show the source image in place of the HTML preview.
- Existing HTML can also be modified from the Atelier with variables protected by
  default; edits create a pending preview and only overwrite the active HTML when
  the user confirms.
- The Atelier includes a dedicated font action for local document fonts:
  `Mike LaTeX`, `Mike Editorial`, and `Mike Premium Serif`.
- The Atelier UI has been simplified around three main paths:
  - create from prompt;
  - create from image;
  - modify HTML;
  with advanced settings collapsed behind a compact options panel.
- The Atelier includes checks for template variables/zones, and can save the
  resulting `.html` into a project so it becomes selectable from Canvas.
- HTML templates can use local premium fonts embedded directly in generated
  HTML:
  - `Mike LaTeX` from STIX Two Text for LaTeX-like notes;
  - `Mike Editorial` from Source Serif 4 for premium readable reports;
  - `Mike Premium Serif` from Cormorant Garamond for elegant titles and
    letters;
  - fonts are inlined as WOFF2 data URLs so local PDF export does not depend on
    CDN/network availability.
- The goal is now:

```text
Atelier = visual structure and reusable HTML template
Canvas = business workflow and zone mapping
Pipelex = deterministic orchestration and JSON outputs
Mike = deterministic HTML render, history, preview, download, PDF export
```

### Automatisation

- Dedicated `Automatisation` navigation tab.
- Upload a DOCX template.
- Detect template variables such as `{EffectiveDate}` and `{ConfidentialityEnd}`.
- Detect simple conditional blocks such as `{#GoverningLaw == "FR"}...{/}`.
- Configure variable types:
  - text;
  - choice;
  - date;
  - number;
  - currency;
  - boolean.
- Add choice options as tags, so options can contain commas.
- Generate a DOCX contract from a form.
- Store generated contracts as regular documents with document versions.
- Authenticated download of generated contracts.
- Reanalyze an existing automation template after parser improvements.
- More robust replacement for Word-split placeholders, e.g. when Word internally splits `{EffectiveDate}` across multiple XML runs.

## Template Syntax Supported in Automatisation

Michelle currently supports a practical V1 subset inspired by the provided Vcode template guide:

- **Variables**
  - `{CounterpartyName}`
  - `{EffectiveDate}`
  - `{Price | currency:"EUR"}`

- **Conditions**
  - `{#GoverningLaw == "FR"}French law clause{/}`
  - `{#GoverningLaw == "UK"}English law clause{/}`

- **Operators**
  - `==`
  - `!=`
  - `>`
  - `<`
  - `>=`
  - `<=`
  - `&&`
  - `||`

- **Formatting filters**
  - `currency`
  - `number`
  - `date`
  - `uppercase`
  - `lowercase`
  - `capitalize`
  - `titlecase`

Known V1 limitations:

- Advanced subtemplates such as `{:include TemplateName}` are not implemented yet.
- `numberAsWords` and `currencyAsWords` are not fully implemented yet.
- Complex arrays/loops are not implemented yet.
- DOCX rendering is more robust than the first V1, but Word templates can still contain edge-case XML structures that need more parser work.

## Key Changes vs Original Mike

### Branding

- Renamed visible product branding from **Mike** to **Michelle**.
- Updated page metadata, visible UI labels, and main app logo text.
- Kept some internal technical names such as `MikeIcon`, `mikeApi`, and `MikeWorkflow` where renaming would create unnecessary migration risk.
- Updated the main logo palette toward a French blue/white/red visual identity.

### Assistant Prompting

- Renamed the assistant system prompt from Mike to Michelle.
- Added French and English versions of the assistant system prompt.
- Added a separate setting for **system prompt language**, independent from UI language.
- System prompt language is sent from the frontend to the backend for:
  - general assistant chat;
  - project assistant chat.
- Added explicit response-language instructions so the setting is visible in model behavior.

### Internationalization

- Added a lightweight i18n system with English/French dictionaries.
- Added `Paramètres > Langue`.
- Added separate controls for:
  - interface language;
  - assistant system prompt language.
- Translated many visible labels across navigation, settings, workflows, canvas, tabular review, and project views.
- Renamed the French “Tabulaire” wording to the cleaner “Tableau / Tableaux”.

### Appearance and Theme

- Added `Paramètres > Personnalisation`.
- Added light/dark mode.
- Added theme accent colors.
- Added contrast and emphasis preferences.
- Added a DOCX generation mode preference:
  - `Structured` enables deterministic backend improvements such as backend-owned contract signature blocks;
  - `AI freeform` lets the model draft the whole DOCX content itself without activating those hard-coded improvements.
- Reworked dark mode from near-black to a softer graphite/dark-gray theme.
- Improved dark-mode compatibility across:
  - sidebar;
  - assistant chat;
  - workflow lists;
  - settings;
  - generated document viewer area.
- Improved assistant input contrast in light mode.

### Assistant UI and Typography

- Reworked assistant answer rendering toward a cleaner reading experience:
  - serif response typography;
  - more readable paragraph rhythm;
  - better dark-mode text color;
  - improved line height and text width.
- Reduced overly gray text in the assistant landing input.
- Improved dark-mode send button and assistant controls.
- Adjusted generated/edit suggestion cards for better dark-mode readability.

### Model Providers and Cost UX

- Added user/API-key support for low-cost providers:
  - MiniMax via `MINIMAX_API_KEY`;
  - DeepSeek via `DEEPSEEK_API_KEY`.
- Added selectable models:
  - `MiniMax-M2.7`;
  - `deepseek-v4-flash`.
- Added a generic OpenAI-compatible `chat/completions` backend adapter for
  MiniMax and DeepSeek, separate from the existing OpenAI Responses adapter.
- Extended provider availability checks across assistant chat, tabular review,
  and workflow runs.
- Added compact `$` / `$$` cost indicators in model dropdown rows.
- Added hover popovers for model metadata:
  - input price per 1M tokens;
  - output price per 1M tokens;
  - Artificial Analysis Intelligence Index.
- Kept the closed model selector minimal; cost and benchmark metadata only
  appears in dropdown/hover states.
- Added `backend/add_minimax_deepseek_api_keys.sql` for existing Supabase
  databases so stored user keys can include `minimax` and `deepseek`.

### DOCX Editing and Generation

- Improved tracked-change editing for structural insertions and targeted replacements/deletions.
- Added `insert_after` style behavior for adding clauses/articles after an anchor paragraph.
- Reduced unwanted inherited bold formatting when inserting body text after bold headings.
- Added Safe DOCX as the default DOCX edit path for supported tracked edits:
  - local dependency: `@usejunior/docx-core` from `../safe-docx-main/packages/docx-core`;
  - current scope: `insert_after` plus targeted `replace` / deletion ranges;
  - automatic fallback to Michelle's legacy DOCX engine if Safe DOCX fails.
- Safe DOCX insertion now supports multi-paragraph inserted clauses by grouping multiple Word revision IDs in the existing `ins_w_id` field.
- Generated DOCX files are post-processed through mandatory Safe DOCX normalization before storage, while still using the existing structured generator for initial drafting.
- Validated insertion after headings and list-like areas without inherited bold, bullets, or `(e)/(f)` numbering artifacts.
- Updated accept/reject handling and frontend highlighting for multi-ID tracked insertions.
- Preserved accept/reject UI for proposed DOCX edits.
- Improved generated DOCX download cards and authenticated downloads.
- Added more robust DOCX automation rendering for Word-split placeholders.
- Refactored generated DOCX rendering into `backend/src/lib/docxGeneration.ts`.
- Restored generated document persistence metadata so generated DOCX cards keep `document_id`, `version_id`, and `version_number`.
- Added a per-device DOCX generation mode sent with assistant chat requests:
  - structured mode sends `structured_docx=true` and allows backend-owned improvements;
  - AI freeform mode sends `structured_docx=false` and disables the hard-coded signature block path for that turn.
- Added a separate per-device DOCX edit mode:
  - `standard` keeps the previous one-pass editing behavior;
  - `two_pass` runs a legal/intention pass followed by a smaller technical DOCX planning pass;
  - the technical prompt is configurable from `Parametres > Personnalisation`;
  - the second pass receives a compact DOCX structure preview rather than the whole contract, so it can focus on choosing a safe operation.
- Added a per-device DOCX pre-router preference in `Parametres > Personnalisation`:
  - enabled by default;
  - default latest-message limit: `2000` characters;
  - model mode: same model as the chat, or a dedicated router model;
  - long messages over the limit skip routing and keep the previous full-tool behavior to preserve quality.
- Updated contract signature generation guidance:
  - signatures should be rendered as a table with one cell/column per party;
  - French labels: `Partie`, `Nom du représentant`, `Qualité du représentant`, `Date`;
  - English labels: `Party`, `Representative name`, `Representative capacity`, `Date`;
  - underscore signature lines such as `____` should not be generated unless explicitly requested.
- Added backend-owned contract signature blocks in structured DOCX mode:
  - the model declares `signature_required`, `signature_language`, and `signature_parties`;
  - the renderer appends the final signature table itself;
  - the same path is ignored when the user selects AI freeform DOCX mode.
- Fixed inherited numbering for signature sections so a final signature block does not become a numbered clause such as `14.2`.
- Added a reliable structural edit operation for final signature blocks:
  - `edit_document` now accepts `operation: "replace_signature_block"`;
  - the operation replaces the detected final signature block with a backend-owned table;
  - it supports French and English labels and up to 6 signing parties;
  - it accepts `signature_fields` so requests such as adding `Titulaire du droit : X` keep the same compact signature table instead of rewriting it as many table rows;
  - it preserves the surrounding Word run/paragraph styling when possible, so the generated signature table does not unexpectedly change font;
  - it creates a clean revised DOCX; Safe DOCX comparison redline is disabled by default after QA showed overbroad redlines on numbered contracts.
- Added a DOCX edit planner/router in front of the applicator:
  - safe small edits still go through tracked `replace` / `insert_after`;
  - adding a new sibling item inside an existing Word list now uses `insert_list_item_after`, which copies the target item's numbering style globally instead of hard-coding a specific clause such as `1.1`;
  - `insert_list_item_after` requires a distinctive text anchor inside the existing item and rejects marker-only anchors like `(a)`, because Word often stores numbering labels outside paragraph text;
  - `insert_list_item_after` also rejects parent-clause anchors that already have child subparagraphs, preventing accidental `1.2` insertions when the intended result is a new `(b)`;
  - explicit clause-block edits now use a local tracked redline for the targeted block, so Michelle can still show one Accept/Reject card without redlining unrelated titles;
  - clause-block replacement is blocked when it looks like the same clause plus a local addition, so adding a new `(b)` does not redraw the whole article;
  - final signature blocks use the structural clean-version path;
  - ambiguous text anchors are blocked instead of guessed;
  - partial replacement of a numbered clause with child paragraphs is blocked to avoid duplicate `(a)/(b)` children;
  - manual numbering in replacement text is blocked for normal tracked edits to avoid `1.1 1.1` and `(a) (b)` artifacts.
- Added two-pass DOCX validation rules:
  - if the user asks for a new sibling list item, the technical plan must use `insert_list_item_after`;
  - the planner blocks a whole `replace_clause_block` when the request is clearly a small local addition;
  - mixed plans are now applied as ordered batches, so a single user request can safely combine `replace`, list insertion, another `replace`, and signature replacement;
  - once a DOCX has been edited successfully in a turn, duplicate follow-up `edit_document` calls on the same file are blocked to prevent loops and unwanted extra rewrites;
  - the assistant prompt now explicitly forbids falling back to `generate_docx` when the user asked to modify an existing attached DOCX.
- Structural DOCX edits do not render Accept/Reject cards or a separate green confirmation card. The UI keeps the normal edited-document download/open card for the generated redline file.
- Added structured edit diagnostics in backend logs: DOCX edit mode, two-pass intention, technical operation choice, operation batches, engine path, requested/applied counts, errors, fallback reason, duplicate-edit blocks, and signature-block detection details.
- Added token-budget diagnostics in backend logs:
  - `[token-budget] stream_start` logs system-prompt, message, tool-schema, DOCX mode, and custom technical-prompt character counts;
  - `[docx-router] start/result` logs whether the DOCX pre-router ran, the selected model, the message length, the validated routing mode, and fallback reasons;
  - `[token-budget] tool_pruning` logs tool names before/after pruning, tool-schema characters before/after, and estimated saved characters;
  - `[tool-budget] batch_start` and `[tool-budget] batch_result` log tool batches and returned tool-result sizes;
  - `[tool-budget] read_document_result` and `[tool-budget] find_in_document_result` distinguish full document reads from targeted search snippets;
  - `[docx-two-pass] technical_call_budget` logs the second-pass prompt/payload/preview sizes.
- Added durable JSONL diagnostics under `logs/docx-diagnostics-YYYY-MM-DD.log`:
  - every chat run gets a shared `runId`;
  - entries include `docx-router:start`, `docx-router:result`, `token-budget:tool_pruning`, and `token-budget:stream_start`;
  - this makes before/after comparisons possible even if stdout/stderr logs are not captured by the launcher.
- Added same-turn read/edit guards:
  - once an exact document version has been returned in full, duplicate full reads in the same assistant turn can be suppressed;
  - once a DOCX has been edited successfully in a turn, duplicate follow-up edits on the same file are blocked to prevent runaway retries.
- Kept the public `generate_docx` interface mono-call for now, but the DOCX helpers are moving toward reusable generated sections so a future multi-prompt contract pipeline can split metadata, plan, clauses, signature, and QA.

### Token Consumption Optimizations

- Assistant system prompts were harmonized and shortened:
  - French prompt reduced from about `13.7k` to about `6.6k` characters;
  - English prompt reduced from about `7.6k` to about `5.0k` characters;
  - detailed Word/DOCX mechanics moved out of the main prompt and into the
    two-pass technical planner/backend validators where possible.
- Added a lightweight DOCX pre-router before the main model call:
  - possible modes: `edit_only`, `generate_only`, `both`, `neither`;
  - `edit_only` keeps `edit_document` but removes `generate_docx`;
  - `generate_only` keeps `generate_docx` but removes `edit_document`;
  - `both` preserves the previous full DOCX toolset;
  - `neither` removes the heavy create/edit DOCX tools while keeping document read/search tools.
- Routing is conservative:
  - disabled router, invalid JSON, API error, unknown mode, ambiguous requests,
    or messages over the configured character limit fall back to `both`;
  - `edit_only` without an available DOCX also falls back to `both`;
  - the router only decides which large tools to send, not the legal edit strategy.
- Measured local QA example:
  - prompt: short generation-only NDA request;
  - without router: `toolSchemaCharsBefore=7884`, `toolSchemaCharsAfter=7884`;
  - with router: mode `generate_only`, `edit_document` removed,
    `toolSchemaCharsAfter=4410`;
  - observed tool-schema saving: `3474` characters for the main model call.
- Important caveat:
  - when router model mode is `same`, the pre-router itself is an additional
    small call using the chat model;
  - CSV OpenAI usage rows for `gpt-5.4-nano` in these tests were from chat-title
    generation, not the DOCX pre-router;
  - net savings depend on request type, cache behavior, and whether the avoided
    tool schema outweighs the extra routing call.
- Next likely token wins:
  - avoid sending workflow tools unless a workflow is selected or relevant;
  - shorten heavy tool descriptions further;
  - keep improving duplicate read/edit guards so later tool turns do not re-read
    the same full DOCX unnecessarily.

### DOCX Findings From Local QA

- Safe DOCX improves DOCX robustness and tracked-change stability, but it does not decide the legal edit strategy by itself.
- A generated contract can still be legally or structurally weak if the LLM chooses the wrong drafting/editing strategy.
- Structured DOCX mode reduces repeated layout mistakes for generated contract signatures, but the freeform mode intentionally gives control back to the model.
- Signature-block edits now use the hybrid reliable path: direct backend-owned block replacement as a clean new document version.
- Normal fine edits still use Safe DOCX tracked changes, so Accept/Reject remains available where it makes sense.
- Mike OSS-style full-block regeneration is still useful as a comparison baseline, but Michelle now preserves the same document/version flow for this repeated legal structure.
- The biggest observed failures before the router/two-pass work were:
  - the model replaced a whole numbered clause when the request only needed a new `(b)`;
  - Word numbering was sometimes duplicated as literal text, e.g. `1.1 1.1` or manual `(a)/(b)`;
  - a target like `Date :` or `Qualite du representant` matched multiple places and caused unsafe retries;
  - structural signature edits could break the compact 2-column table into many rows;
  - after a successful edit, the model could keep trying additional edits in the same turn;
  - Safe DOCX `compareDocuments` over-redlined numbered contracts, including unrelated headings, so comparison redline is disabled by default for structural blocks.
- The current fix is not a case-by-case patch for one NDA:
  - the router classifies edit shapes before execution;
  - list-item insertion copies the target Word numbering and style instead of inventing labels;
  - ambiguous anchors are refused rather than guessed;
  - repeated legal blocks such as signatures have backend-owned operations;
  - two-pass mode separates legal intent from low-level DOCX operation selection.
- Local usage analysis from minute-level OpenAI usage exports showed the main
  cost/reliability win came from stopping edit loops:
  - problematic DOCX runs before the guards used roughly `15-22` model requests,
    `5-8` edit attempts, and about `75k-91k` input tokens;
  - later guarded runs used about `7` model requests, `1` edit attempt, and
    about `33k` input tokens;
  - this lowers the cost of the complete DOCX run by roughly half or more on
    the observed NDA tests, even though individual model calls are still fairly
    heavy because the system prompt and tool schemas remain large.
- Remaining DOCX caveat: full legal renumbering and a generic semantic `replace_any_block` engine are still future work.

### Flow / Canvas V2

- Added a dedicated **Canvas** navigation entry.
- Separated Canvas navigation state from regular Workflows.
- Added flow type support in backend workflow APIs.
- Added visual `Selection -> Condition/Switch -> Branches` execution logic.
- Fixed branch execution so true/false routes do not fall through to sibling branches.
- Added `Switch` flow blocks for exact-match routing to 3+ branches.
- Added `switch.config.cases[]` and `default_step_id` support in the canvas model and backend runner.
- Added switch edge labels for each case value and optional default branch rendering.
- Added a quick action to create a switch from selection choices.
- Updated the run preview logic so it follows condition and switch routes.
- Added explicit final-output streaming for workflow runs.
- Added protection against accidental sibling-branch links.
- Added prompt-level model configuration:
  - prompt blocks store `config.model`;
  - new prompt blocks default to `gpt-6.1-sol`;
  - short/cheap tasks can use `gpt-6-luna`;
  - backend execution resolves the model per prompt block;
  - missing provider keys block the run with the offending block/model/provider.
- Removed the flow-run global model selector; the run wizard now executes with
  the models already configured inside prompt blocks.
- Added JSON Blueprint import from the Canvas page:
  - `docs/canvas-blueprint-json-guide.md` documents the GPT-facing format;
  - `docs/canvas-blueprint-test.json` provides a modular analysis example;
  - the importer creates `type: "flow"` workflows and redirects to the canvas.
- Added modular variable assembly support in blueprint examples:
  - specialized prompts produce variables such as `resume_contrat`,
    `clauses_cles`, `risques_contrat`, and `questions_prioritaires`;
  - a final prompt assembles those variables into `analyse_finale`;
  - the response block displays the final assembled variable.
- Added canvas actions:
  - add linear step;
  - add condition branch;
  - add switch branch;
  - add final response;
  - connect to an existing block;
  - modify block.
- Replaced the old block modal with a right-side node inspector.
- Added controlled type conversion between block types from the inspector.
- Added inline title/subtitle editing directly on canvas cards.
- Added centered canvas reset behavior.
- Added cleanup for orphaned condition branches when deleting conditions.
- Added cleanup for switch cases/default targets when deleting linked blocks.
- Added visual-only note and arrow annotations:
  - inserted from the canvas toolbar;
  - movable by dragging;
  - saved in `flow_config`;
  - ignored by backend execution;
  - simplified style controls for note style/size and arrow direction/line style.
- Kept the workflow JSON format backward-compatible for existing condition-based flows.
- Inverted the Pipelex Canvas generation flow:
  - the creator now asks the model for a raw `.mthds` Pipelex bundle first;
  - Pipelex validates that bundle locally;
  - Mike parses the validated bundle back into `flow_config` only to render the visual canvas;
  - this makes Pipelex/MTHDS the source of truth for generated Canvas workflows instead of treating it as a late export format.
- Updated the Pipelex Canvas generation prompt to optimize context:
  - early extraction pipes should read the full `DocumentText`;
  - later analysis/synthesis pipes should consume compact extracted variables such as facts, clause maps, risk evidence, obligations, or short quotes;
  - later pipes should not receive the full contract again unless they genuinely need to inspect the original text.
- Pipelex Canvas execution now sends `engine: "pipelex"` from the run wizard, so generated Canvas workflows are executed by the Pipelex runner rather than the legacy Mike step runner.
- Canvas workflows now persist their Pipelex source bundle in `flow_config.pipelex_mthds`:
  - generated Canvas workflows save the raw validated `.mthds` bundle;
  - manual Canvas saves refresh the stored bundle from the current visual graph;
  - Pipelex runs execute the saved bundle instead of compiling a fresh source only at run time;
  - temp `workflow.mthds` files are now runtime copies of the saved bundle, not the only source of truth.
- Added Pipelex bundle editing from the Canvas toolbar:
  - `Modifier Pipelex` opens a prompt box for natural-language changes to the current `.mthds`;
  - the backend edits the complete bundle, validates it with Pipelex, remaps it to the visual canvas, and stores the new `flow_config.pipelex_mthds`;
  - this is intended for changes such as adding a specialist branch, turning sequential analyses into a `PipeParallel`, or rewriting one pipe prompt while keeping the rest of the method.
- Added native Canvas parallel blocks:
  - the visual canvas now lays workflow blocks left-to-right, closer to Pipelex graph reading order;
  - `parallel` blocks can point to several prompt branches and then continue to a synthesis/fan-in block;
  - Canvas-to-MTHDS compilation now emits a real `PipeParallel` with `branches = [...]` and `add_each_output = true`;
  - the legacy Mike fallback runner can execute prompt branches concurrently, while Pipelex remains the preferred execution engine.
- Pipelex run output reading is more robust:
  - Mike now searches Pipelex output files such as `main_stuff.md`, `main_stuff.json`, `live_run.json`, and `working_memory.json`;
  - failed output reads keep produced temp files when possible for debugging instead of deleting the evidence immediately.
- Canvas workflows can now be launched from the classic assistant chat:
  - the chat input has a dedicated `Canvas` button next to project documents and assistant workflows;
  - selecting a Canvas sends a `[Canvas: ...]` marker, so the backend calls `run_canvas_workflow` instead of the legacy `read_workflow`;
  - Canvas launch events are surfaced as `Launched Canvas` rather than `Applied Workflow`, so assistant workflows and Pipelex Canvas runs are distinguishable in the chat timeline;
  - chat-launched Canvas runs also create `workflow_runs` rows, so the Canvas UI history shows runs started from chat with their final output and generated DOCX metadata.
- Chat-launched Canvas DOCX behavior now follows the Canvas/MTHDS instructions:
  - if the user explicitly asks for no DOCX/Word output, no DOCX is generated;
  - otherwise Mike generates a DOCX when the stored `.mthds`, Canvas prompts, or user request call for Word/DOCX/export output;
  - direct `doc_created` events from Canvas execution render as the same downloadable DOCX cards used by classic `generate_docx`.
- Canvas DOCX export now uses a dedicated plain-note Safe DOCX rendering path:
  - no automatic legal clause numbering for analysis notes;
  - no accidental `1.`, `3.1`, `(a)` list hierarchy on normal paragraphs;
  - Markdown tables emitted by Pipelex/LLM notes are parsed into real Word tables instead of being printed as raw `| column |` text;
  - simple Markdown markers such as `**bold**` are stripped before DOCX rendering;
  - contract-style legal numbering remains available for the other Safe DOCX generation paths.
- Improved workflow run wizard:
  - saves flow before running;
  - shows more accurate prompt preview for the selected path;
  - shows Pipelex execution state while a run is active;
  - supports no-document runs.

### Canvas UI Polish

- Reworked canvas cards toward a cleaner product UI:
  - compact premium cards;
  - icon/type header;
  - subtle borders/shadows;
  - dotted canvas background;
  - clearer orthogonal connectors;
  - true/false and switch-case labels;
  - larger map area.
- Added contextual `...` menus on blocks.
- Replaced the crowded always-visible add buttons with a compact `Ajouter un bloc` menu.
- Added direct inline title/subtitle editing on blocks.
- Added draggable note/arrow annotations for explaining a canvas without affecting runtime.
- Fixed dark-mode contrast in Canvas/Pipelex modal controls, especially the allowed-tools selector.
- Improved card accessibility labels:
  - `Question posée`;
  - `Analyse IA`;
  - `Résultat affiché`;
  - `Documents utilisés`;
  - `Branchement`.
- Replaced confusing `Collecte final` style badges with clearer business labels plus discreet technical tags:
  - `Variable: Selection`;
  - `Sortie: final`;
  - `Affiche: final`.
- Improved canvas annotation handling:
  - notes use the same light/dark border language as regular cards;
  - arrow text stays above the arrow SVG;
  - drag interactions no longer select text from nearby blocks.

### Workflow Run UX

- Added a “full result” button for long workflow results.
- Added run-history compaction and full-history access.
- Fixed cases where results disappeared too quickly or failed to render visibly.
- Fixed branch/switch execution so branch-local response blocks stop cleanly instead of falling through into unrelated siblings.
- Added explicit `final_output` streaming from the backend runner to keep the full-result modal aligned with the actual final variable.
- Fixed the full-result modal so it only opens a static snapshot of the final
  `final_output`, not intermediate prompt outputs from multi-prompt canvas runs.
- Replaced workflow-run model selection with prompt-block model selection.
- Improved handling of empty model responses and document-heavy prompts.
- Added HTML run output actions:
  - preview generated HTML in a modal;
  - download generated HTML;
  - download run logs;
  - convert generated HTML to PDF.
- HTML-to-PDF conversion uses local Chrome/Edge headless printing instead of
  third-party web converters:
  - Edge is preferred on Windows because it has been more stable locally;
  - automatic browser print headers/footers are disabled;
  - A4 page sizing is respected from the template;
  - margins are owned by the generated HTML template, not added later by the
    converter.

### Automatisation V1

- Added backend routes under `/automations`.
- Added frontend API client helpers for automation list/create/update/delete/reanalyze/generate.
- Added automation template storage paths.
- Added automation output storage paths.
- Added a lightweight DOCX template parser and renderer.
- Added generation output insertion into `documents` and `document_versions`.
- Added authenticated blob download for generated automation outputs.
- Added scroll-safe automation pages.

### Project Notes / Typst V1

- Added backend routes under `/projects/:projectId/notes`.
- Added a persistent `project_notes` table for project notes.
- Added `backend/project_notes.sql` as the incremental SQL script for existing Supabase databases.
- Added storage paths for generated `.typ` and PDF outputs.
- Added backend PDF compilation using the embedded Typst compiler.
- Added project-access checks for note listing and creation.
- Added owner-only update/delete behavior for notes.
- Added a separate Typst template document selector so `.typ` layout files are not treated as legal sources.
- Reused existing PDF/DOCX text extraction paths for document-grounded note generation.
- Reused the frontend model selector and user API-key availability checks for note generation.
- Added frontend API client helpers for list/create/update/delete note operations.
- Added a two-pane note UI:
  - note list and generation form on the left;
  - Typst source editor and PDF preview on the right.

### Legal Tooling / MCP Exploration

- Canvas currently has a disabled placeholder for future `Outil MCP` / legal tool blocks.
- Planned legal-tool block behavior:
  - call an external legal source/tool from a canvas step;
  - write the result into a workflow variable;
  - allow later prompt blocks to use that variable.
- The intended UX is closer to a built-in n8n tool node than to a normal prompt block:
  - choose provider/tool;
  - configure query inputs from variables;
  - produce a named output variable;
  - reuse that variable in downstream prompts or responses.
- Candidate providers discussed:
  - OpenLégi for a fast MCP-like prototype over legal sources;
  - Judilibre for jurisprudence-focused search;
  - direct PISTE/Légifrance API for a more official/controlled production path.
- PISTE OAuth application setup has been started manually, but API subscription/habilitation still needs to be completed before Michelle can call Légifrance/Judilibre directly.
- No legal-source provider is wired into runtime execution yet.

### Data / Reliability Fixes

- Fixed project/document list interactions impacted by no-doc mode.
- Fixed workflow route preview vs saved flow mismatch by saving before run.
- Fixed nested `<button>` hydration error in canvas cards.
- Fixed canvas pan state crash caused by null drag state.
- Fixed dark-mode traces in the collapsed sidebar when opening generated documents.
- Fixed automation variable detection reading Word XML attributes as fake variables.
- Fixed automation choice editing so choices can contain commas.
- Added backend build and frontend TypeScript validation after major changes.

## Known Technical Debt

- Some internal symbols still use Mike naming for stability:
  - `MikeIcon`;
  - `mikeApi`;
  - `MikeDocument`;
  - `MikeWorkflow`;
  - localStorage keys such as `mike_locale`.
- Some backend prompts outside general assistant chat still mention Mike or remain English:
  - tabular review chat prompt;
  - flow run prompt;
  - some tracked-edit author metadata.
- Public icon metadata references files such as `/icon.svg`, `/favicon.ico`, and `/apple-touch-icon.png`; public assets should be normalized before release.
- Dark mode has improved substantially but still needs final QA across every modal and generated document state.
- DOCX tracked editing is better but still not a full legal drafting engine:
  - no full legal renumbering engine yet;
  - Safe DOCX is used for supported `insert_after`, `replace`, and deletion edits, with legacy fallback;
  - generated DOCX starts from the existing generator and is normalized by Safe DOCX rather than authored natively by Safe DOCX;
  - multi-paragraph Safe DOCX insertions reuse comma-separated IDs as a compatibility bridge, not a final data model;
  - no complete semantic locator for commands like "delete clause (a)" across all numbering/list variants yet;
  - the DOCX edit planner blocks the most dangerous clause/table ambiguities, but `update_table_cells` is still blocked in V1 unless a safer table-specific operation is added;
  - `replace_signature_block` and `replace_clause_block` exist for the first repeated legal structures, but there is no generic `replace_block` / `replace_range` operation yet for every section type;
  - clause-block edits are locally tracked, while signature-block edits still write clean replacement versions by default;
  - two-pass editing reduces variance, but it is a local browser setting and only applies when the frontend sends `docx_edit_mode=two_pass`;
  - the technical prompt is configurable, which is useful for QA, but a bad custom prompt can still make the planner refuse edits or choose weaker anchors;
  - `DOCX_STRUCTURAL_REDLINE=compare` can be used for experiments, but Safe DOCX comparison currently over-redlines some numbered contracts;
  - generated contract signature tables are backend-owned only when structured DOCX mode is enabled; AI freeform mode remains model-authored by design;
  - generation is still a mono-prompt draft plus deterministic helpers, not yet the future multi-prompt contract pipeline;
  - some Word edge cases may still require manual QA.
- Automation template rendering is V1:
  - no loops/arrays yet;
  - no subtemplates yet;
  - no full “amount/date in words” support yet;
  - no generation history UI yet;
  - no project destination selector yet.
- Typst project notes are V1:
  - no browser-side live Typst preview yet;
  - no detailed citation system inside generated PDFs yet;
  - no note sharing controls beyond project access and note ownership;
  - generated PDFs are not inserted into the regular document/version system;
  - generation quality depends on the selected model producing valid Typst;
  - PDF compilation uses the backend Typst compiler dependency;
  - existing databases must run `backend/project_notes.sql` before the `Notes` tab can load or generate notes.
- Canvas / flow runtime now supports first-pass parallel fan-out/fan-in:
  - visual `parallel` blocks currently support prompt branches;
  - nested parallel branches, parallel tool/MCP blocks, and richer branch result schemas are still future work;
  - switch cases still route to one branch, not several branches at once.
- Canvas HTML templates are V1:
  - new Atelier templates should use neutral zones, but older templates may
    still contain semantic `data-mike-bind` / `data-mike-bind-html` variables;
  - zone detection from arbitrary existing HTML is heuristic and may require
    manual mapping or template cleanup;
  - if an old template contains its own `max-width`, nested wrappers, or
    oversized padding, PDF margins can still look too large until the template
    is regenerated or re-templateized;
  - HTML remains the primary visual output for this path; DOCX conversion from
    HTML is intentionally deferred.
- Pipelex-backed Canvas runs support deterministic `PipeSequence`,
  `PipeCondition`, and first-pass `PipeParallel` workflows, but the visual
  editor is still a Mike projection of the `.mthds` bundle rather than a full
  native Pipelex graph editor.
- The durable source model is now hybrid but Pipelex-first: `flow_config.pipelex_mthds`
  stores the actual `.mthds` bundle and `flow_config.steps` stores the visual
  projection used by the Canvas editor.
- The current recommended legal-contract workflow pattern is:
  - extract compact contract evidence from the full document once;
  - run specialist analyses from that compact evidence;
  - assemble the final note/DOCX-ready result from specialist outputs;
  - avoid passing the whole contract through every later prompt.
- Pipelex is currently installed as a local Python virtual environment for
  development:
  - `mike-main/.venv` is intentionally ignored by Git;
  - the backend resolves `mike-main/.venv/Scripts/pipelex.exe` before older
    POC/global fallbacks;
  - this keeps the app self-contained on the developer machine, but it is not
    yet a user-friendly installer;
  - V2 packaging should add an accessible setup/installer flow that installs
    or updates the Pipelex dependency automatically.
- Canvas annotations are useful but still lightweight:
  - no resize handles;
  - no draggable arrow endpoints;
  - no snap-to-node annotation anchoring;
  - note and arrow elements are stored in `flow_config`, not in a dedicated annotation table.
- Legal-source / MCP blocks are not implemented yet:
  - no OpenLégi, Judilibre, Légifrance, or PISTE runtime adapter yet;
  - no secure credential UI for those providers yet;
  - no provider-specific output schemas or source-link rendering yet;
  - PISTE credentials alone are not enough until the relevant API subscription/habilitation is active.
- Image/logo asset library is deferred:
  - reusable image assets for templates are not centralized yet;
  - future document templates should be able to reference a project-level image library instead of ad-hoc files.
- Frontend production build can fail in restricted-network environments because Google fonts may be fetched during Next.js build unless font loading is localized.

## Suggested V2 Priorities

1. **DOCX reliability**
   - Stronger structured insertions.
   - Better legal clause insertion.
   - Basic renumbering.
   - Style-safe generated text.
   - Add guarded block-level edit operations for signatures and other repeated legal structures.
   - Extend backend-owned components beyond the current structured-mode signature block.
   - Add richer edit diagnostics/logging for failed matches and fallback attempts.

2. **Project memory**
   - Parties, definitions, negotiation preferences, clause preferences.
   - Reusable project context across Assistant, Canvas, Workflows, Tableaux, and Automatisation.

3. **Unified tools**
   - Shared document picker and generation history across all modules.
   - Consistent generated-document cards everywhere.
   - Consistent model and prompt settings.

4. **Canvas / Workflow V2**
   - Better path preview before and after a run.
   - More reusable canvas templates for legal use cases.
   - Stronger debugging of branch outputs and variable values.
   - Proper fan-out/fan-in blocks for clause-by-clause analysis followed by a meta-analysis.
   - Better annotation controls: resize handles, arrow endpoints, and optional node anchoring.

5. **Legal-source tools**
   - Implement an `Outil juridique` canvas block.
   - Start with a provider that is fast to demo, such as OpenLégi or Judilibre depending on access.
   - Add direct PISTE/Légifrance support once subscription/habilitation is confirmed.
   - Store provider credentials safely through environment variables or a dedicated secrets UI.
   - Return structured outputs with source titles, dates, URLs, and snippets where available.

6. **Automatisation V2**
   - Wizard: upload -> variables -> form -> generate.
   - Required-field validation.
   - Generation history.
   - Project destination selector.
   - Preview of variables and conditional blocks in the template.

7. **Typst Notes V2**
   - Browser-side live Typst preview.
   - Better generated note templates.
   - Optional conversion of generated PDFs into project documents.
   - More robust compile-error display and recovery.
   - Citation-aware notes with traceable references back to source documents.
   - Note history/versioning.
   - Project-level image/template asset library.

8. **Production packaging**
   - Supabase migrations.
   - Seed data.
   - Local setup scripts.
   - Pipelex installer/update step for `mike-main/.venv`.
   - E2E tests.
   - Better error pages and empty states.

## Deployment Direction

The project decision is to keep `Guinizzelli/miche` as the working repository
and move toward a hosted setup, rather than requiring a local Supabase and
Docker installation for everyday use:

- Vercel will host the web app and API.
- Managed Supabase will provide Postgres, Auth, and file storage.
- Model-provider credentials will be configured through Mike's user settings
  or deployment environment variables.
- Once this deployment path is implemented, using the deployed app will not
  require Docker or a local Supabase instance. Local development can remain
  available as an optional workflow.

The first hosted deployment foundation is now in the repository:
`vercel.json` defines the web/API services, `backend/Dockerfile` packages the
API with its document and Pipelex runtimes, and production API calls default to
same-origin `/api`. The API image bootstraps a fresh Supabase schema and applies
tracked, idempotent migrations on startup. This has not yet been built or
smoke-tested in the target Vercel account. Hosted files use a private Supabase
Storage bucket. See [Hosted Deployment](docs/deployment-vercel.md) for
environment setup and the test checklist. Use a dedicated staging Supabase
project; do not point test deployments at production data.

The planned hosted deployment should preserve the current product boundaries:

```text
Atelier = visual structure and reusable HTML template
Canvas = business workflow and zone mapping
Pipelex = workflow execution and structured outputs
Mike = deterministic HTML rendering, run history, preview, download, PDF export
Vercel = web app and API
Supabase = hosted database, authentication, and private file storage
```

In Miche's current deployment configuration the API handles workflow runs
directly; a separate background worker is not included.

## Local Setup

Install dependencies:

```bash
npm install --prefix backend
npm install --prefix frontend
```

Pipelex is used by the Canvas workflow mapping/validation layer. In local
development, install it inside the project venv instead of relying on a global
user install:

```powershell
C:\Users\matte\.local\bin\uv.exe venv .venv
C:\Users\matte\.local\bin\uv.exe pip install --python .venv\Scripts\python.exe pipelex==0.29.0
```

This is a temporary developer setup. Later, Michelle should provide an
accessible installer/setup command so users do not have to manage Python/uv
manually.

Create local env files from the examples:

```bash
cp backend/.env.example backend/.env
cp frontend/.env.local.example frontend/.env.local
```

Run `backend/schema.sql` in the Supabase SQL editor for a fresh database.

For an existing database that predates the Project Notes feature, also run:

```bash
backend/project_notes.sql
```

Rerun the same script if the database already has project notes but does not yet
have `project_notes.typst_template_document_id`.

For an existing database that predates MiniMax/DeepSeek API-key support, also
run:

```bash
backend/add_minimax_deepseek_api_keys.sql
```

On Windows, the recommended local launcher is:

```bat
.\launcher.bat
```

It keeps one menu window open with start/stop/status/log controls for the
backend and frontend. It can also check Docker status and try to start the
Docker engine without opening the Docker Desktop UI; if the service alone is
not enough on the local machine, it falls back to starting Docker Desktop
minimized. It can also start/stop a local `minio` container on ports `9000`
and `9001`. Use `Lancer tout (Docker + MinIO + app)` when you want the whole
local stack ready in one go.

If you prefer two separate terminal windows, use:

```bat
.\start-dev.bat
```

The launcher stores runtime PID files in `.launcher/` and writes timestamped
service logs under `logs/`, for example `logs/backend.20260517-024210.out.log`.
If port `3001` or `3000` is already in use by a server the launcher did not
start, the menu reports that instead of launching a duplicate service.

Or start them manually.

Start the backend:

```bash
npm run dev --prefix backend
```

Start the frontend:

```bash
npm run dev --prefix frontend
```

Open:

```bash
http://localhost:3000
```

## Required Services

- Supabase Auth and Postgres.
- Supabase Storage for hosted files; MinIO remains available for local testing.
- At least one supported model provider key, depending on enabled models:
  - `GEMINI_API_KEY`;
  - `ANTHROPIC_API_KEY`;
  - `OPENAI_API_KEY`;
  - `MINIMAX_API_KEY`;
  - `DEEPSEEK_API_KEY`.
- LibreOffice for DOC/DOCX to PDF conversion.
- Chrome or Edge for HTML-to-PDF conversion from Canvas/Atelier HTML outputs.
  On Windows the backend tries Edge first, then Chrome; `CHROME_PATH` can be
  set to force a specific executable.

## Validation Commands

Backend:

```bash
npm run build --prefix backend
```

Frontend TypeScript:

```bash
npm exec --prefix frontend tsc -- --noEmit
```

Frontend production build:

```bash
npm run build --prefix frontend
```

## License

AGPL-3.0-only. See `LICENSE`.
