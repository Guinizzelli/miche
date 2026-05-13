# Safe DOCX Integration Notes

## Local source

- Local checkout: `C:\Users\matte\Documents\LegalTech\safe-docx-main`
- License: MIT
- Relevant packages:
  - `@usejunior/docx-core`: low-level DOCX primitives, tracked changes, paragraph insertion, comparison.
  - `@usejunior/docx-mcp`: MCP/tool layer built on top of `docx-core`.
  - `@usejunior/safe-docx`: wrapper package for the MCP server.

## Why it is relevant for Michelle

Michelle currently uses a custom backend engine in `backend/src/lib/docxTrackedChanges.ts`.
It works for simple tracked replacements and structural insertions, but complex Word files expose edge cases:

- inserting after bold headings can inherit title/list formatting;
- inserting into numbered/list regions can continue numbering unexpectedly;
- split runs and Word XML noise make anchor matching fragile;
- accept/reject support depends on the shape of generated `w:ins` / `w:del`.

Safe DOCX already has production-oriented primitives for:

- stable paragraph bookmarks (`_bk_*`);
- formatting-preserving replacements;
- tracked insertions/deletions;
- paragraph insertion with explicit `style_source_id`;
- clean/tracked output variants;
- accept/reject/extract revision primitives;
- normalization of fragmented runs before edits.

## Validation already done

- `npm ci` completed in `safe-docx-main`.
- `npm run build -w @usejunior/docx-core` completed successfully.
- `npm run build -w @usejunior/docx-mcp` completed successfully.
- Targeted Vitest launch hit a local config/access issue (`Cannot read directory "../../../../.."`) before running tests. This is an environment/test-runner issue, not a TypeScript build failure.

## Recommended integration strategy

Do not replace Michelle's DOCX engine in one shot.

Use a staged adapter:

1. Keep `applyTrackedEdits` as the public backend entry point.
2. Use a Safe DOCX-backed path for supported `insert_after`, `replace`, and deletion edits.
3. Keep the existing engine as fallback for all failures.
4. Keep generation on Michelle's existing structured generator for now, then normalize the generated package through Safe DOCX.

This targets the real pain first: new clauses/articles.

## Adapter requirements

The adapter should:

- load the DOCX with `DocxDocument.load`;
- normalize runs and insert bookmarks;
- resolve the same `find` / `context_before` / `context_after` anchors Michelle already sends;
- choose a body-style paragraph near the anchor, not the anchor itself if it is a heading/list;
- call `insertParagraph` with `styleSourceId`;
- create revision context with author `Michelle`;
- seed revision IDs above existing `w:id` values;
- return the same `AppliedChange[]` shape expected by the UI.

## Important limitation

Safe DOCX's `insertParagraph` still uses anchor formatting when `style_source_id` is omitted.
So it does not automatically solve bold/list inheritance unless Michelle supplies or the adapter computes a safe body-style source paragraph.

That means our integration must add a style-source selection layer.

## Current status

Safe DOCX is now the default backend path for structural `insert_after` edits:

- input: existing DOCX bytes + one or more supported `insert_after`, `replace`, or deletion edits;
- output: DOCX bytes + tracked paragraph insertions/replacements/deletions;
- fallback: any unsupported case or Safe DOCX failure returns to Michelle's existing legacy engine;
- test cases:
  - insert after a bold heading;
  - insert after a numbered subclause;
  - insert multi-paragraph clause;
  - replace a local phrase;
  - delete a paragraph body without leaving a residual numbered paragraph after accept;
  - accept/reject still works in Michelle UI.

Multi-paragraph insertions are represented as comma-separated Word revision IDs in the existing `ins_w_id` field. This keeps the database schema compatible for the spike while allowing accept/reject and UI highlighting to resolve the full inserted block. A later migration can replace this with a proper grouped revision table if the feature becomes core.

Generated DOCX files are also passed through Safe DOCX normalization before storage. This does not make Safe DOCX the native drafting engine yet: the initial legal document is still built by Michelle's existing `docx`-based generator, then normalized for cleaner downstream editing.
