# Michelle

Michelle is a work-in-progress fork/customization of the open-source Mike legal AI platform.

It is a document-centric legal AI workspace with assistant chat, project document management, tabular review, visual workflow/canvas runs, contract automation from DOCX templates, and project-scoped Typst notes for polished PDF note generation.

> Current status: active local development. This README is intended as a future GitHub handoff document when the project is pushed.

## Repository Structure

- `frontend/` — Next.js application.
- `backend/` — Express API, Supabase access, model-provider calls, document processing, and workflow execution.
- `backend/schema.sql` — Supabase schema for fresh databases.

## Main Features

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
- Improved workflow run wizard:
  - saves flow before running;
  - shows more accurate prompt preview for the selected path;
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
- Added direct inline title/subtitle editing on blocks.
- Added draggable note/arrow annotations for explaining a canvas without affecting runtime.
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
- Improved model selection for workflow runs.
- Improved handling of empty model responses and document-heavy prompts.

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
- Canvas / flow runtime is still single-path:
  - no parallel fan-out/fan-in execution yet;
  - no built-in meta-analysis block that aggregates multiple branch outputs yet;
  - switch cases route to one branch, not several branches at once.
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
   - E2E tests.
   - Better error pages and empty states.

## Local Setup

Install dependencies:

```bash
npm install --prefix backend
npm install --prefix frontend
```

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
- S3-compatible object storage, such as Cloudflare R2 or MinIO locally.
- At least one supported model provider key, depending on enabled models:
  - `GEMINI_API_KEY`;
  - `ANTHROPIC_API_KEY`;
  - `OPENAI_API_KEY`;
  - `MINIMAX_API_KEY`;
  - `DEEPSEEK_API_KEY`.
- LibreOffice for DOC/DOCX to PDF conversion.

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
