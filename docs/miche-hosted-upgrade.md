# Miche hosted upgrade notes

This branch starts from upstream Mike `2.1.0` (`02073bcb`, 2026-11-18) and
keeps Miche's current production branch untouched while compatibility is tested.
It is an integration branch, not a production-ready replacement yet.

## Hosted configuration

Mike's Vercel startup script already accepts the Supabase variable names used
by the existing Miche deployment:

| Purpose | Accepted variables |
| --- | --- |
| Supabase URL | `SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_URL` |
| Server key | `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` |
| Public key | `SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_ANON_KEY`, or `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| Session database connection | `DATABASE_URL` or `POSTGRES_URL_NON_POOLING` |

The startup script defaults to Supabase Storage and the private `mike` bucket.
It also stores generated signing and API-key encryption secrets in
`mike_deploy.secrets`, so deployments do not need those values committed to
the repository. Existing Vercel environment variables remain in Vercel; do not
copy their values into this file.

Saved Miche API keys use a different AES key derivation from Mike 2.1.0. The
credential reader now attempts Mike's current derivation first, then the
legacy SHA-256 derivation using the old Miche secret variables. This is a
read-compatibility path only: once a key is saved again, Mike writes it using
the current format. The fallback never logs secret values.

The chat turn builder also reuses the assistant history it already loads for
document context when replaying prior tool events, avoiding a second history
read on the ordinary chat path. Models that need prior citations keep the
specialized read.

Miche's direct MiniMax key can still be saved in personal or organization
provider settings. A configured OpenAI-compatible model can use that key; for
example, add entries like these to the deployment's `MIKE_MODEL_CONFIG_JSON`
and adjust their model IDs to the provider catalog you want to expose:

```json
{
  "models": [
    {
      "id": "minimax-direct",
      "label": "MiniMax",
      "provider": "openai-compatible",
      "location": "cloud",
      "baseUrl": "https://api.minimax.io/v1",
      "apiModel": "MiniMax-M3.1-Flash",
      "apiKeyProvider": "minimax"
    },
    {
      "id": "deepseek-direct",
      "label": "DeepSeek",
      "provider": "openai-compatible",
      "location": "cloud",
      "baseUrl": "https://api.deepseek.com/v1",
      "apiModel": "deepseek-flash",
      "apiKeyProvider": "deepseek"
    }
  ]
}
```

These are optional model declarations, not hard-coded catalog entries. Confirm
the exact model IDs and tool-calling support against the provider account
before enabling them.

## Database compatibility gate

Miche's hosted deployment records migrations in
`mike_deploy.schema_migrations`. Mike 2.1.0 expects
`public.schema_migrations` and a newer schema. The startup script now detects
Miche's ledger and stops before running schema changes, even if a Mike ledger
was also created during an earlier attempt. This is deliberate:
the Miche schema is not a verified Mike migration baseline, so pointing the
new version at the current database must wait until a database copy has been
upgraded and checked.

Before changing the production deployment:

1. Create a separate Supabase database or a verified restorable copy.
2. Determine a migration baseline by comparing the Miche schema with Mike's
   migration history; do not mark migrations applied based only on dates.
3. Run Mike's pending migrations against the copy and verify sign-in, projects,
   documents, workflow history, and stored API keys.
4. Keep the existing Miche deployment available until the upgraded copy passes
   those checks.

### Read-only inventory of `miche-hosted` (2026-11-20)

Read-only SQL checks found one `auth.users` account, one `user_profiles` row,
and one saved personal `openai` API key. There are no projects, documents,
workflows, workflow runs, project notes, or DOCX analysis templates. Miche's
ledger contains only `20261120_01_project_notes.sql` and
`20261120_02_provider_model_keys.sql`; Mike's `public.schema_migrations` does
not exist. No database-changing SQL was run.

The old installation has no `mike_deploy.secrets` table. Miche encrypted
provider keys using SHA-256 of its legacy secret, normally `SUPABASE_SECRET_KEY`.
The new reader's fallback for that format is implemented and its focused test
passes. Keep the exact old secret available to the upgraded backend until the
saved key is re-entered and saved again. Never copy its value into this guide.

The schema comparison confirms this is not an additive upgrade: Mike 2.1.0 has
about 79 public tables versus Miche's 19, and changes ownership/sharing and
document metadata in shared tables. There is no verified Mike migration
baseline for this database. Do not remove the startup guard, guess a baseline,
or run `schema.sql` against it.

A static comparison against 160 historical Mike `schema.sql` snapshots did
not find an exact match for Miche's schema. The closest snapshot matched only
9 of the 19 Miche tables exactly; core differences remained in profiles,
documents, workflows, and chat messages. This reinforces that a migration
baseline cannot safely be inferred from dates or from one matching table.

Project Typst notes are now ported in this integration branch: the project UI,
access-checked API, private Typst/PDF storage, and a new migration are present.
That migration has **not** been applied to any hosted database. Test it only
against a disposable database copy first.

The standalone Atelier prompt/image/HTML editor is ported, including
project-scoped HTML template listing and saving, local premium font embedding,
and its Docwow conversion runtime. The Pipelex method compiler/runtime and a
Chromium-backed HTML-to-PDF endpoint are also present. Canvas now has its own
list/detail UI, flow editor, Pipelex mapping/generation/editing, visual HTML-zone
mapping, model audit/application, run history, HTML rendering, and DOCX
template/rendering endpoints. DOCX remains an optional output; HTML is still
the preferred visual output.

The Canvas, DOCX, project-note, and MiniMax migrations are drafted but have not
been applied. The separate Supabase project `miche-hosted` is confirmed healthy
in `eu-west-1`; its Miche-specific ledger has two rows, but it has no verified
Mike baseline. The existing `Rempaira` project was not changed. Generated HTML
and DOCX files now go through the Documents
module's transactional version-creation RPC instead of inserting directly
into `document_versions`. Atelier's HTTP routes are mounted from its module,
and the custom modules have explicit service facades. Backend build and
focused Canvas/project/note tests pass in the integration worktree. Canvas now
supports both the standard Mike prompt runner (sequential prompts, parallel
prompt branches, conditions, switches, and response selection) and the
Pipelex runner. Standard-run outputs persist generated step results, not the
source document inputs. Frontend type checking passes. The default Turbopack
production build stalled before compiling in this Windows session, but the
Webpack production build completed successfully with elevated write access and
one worker (`MIKE_NEXT_BUILD_CPUS=1`). It reports a non-blocking top-level-
await compatibility warning from the DOCX editor dependency.

Latest local checks: backend TypeScript build passes; 78 focused backend tests across 16 files pass, including architecture, Canvas/project/note, and generated-document persistence coverage. Frontend type checking, the Webpack production build, and 45 focused project/workflow/model-selection tests pass. The schema migration manifest checks pass. The full backend test run is not green and was stopped after widespread failures and timeouts; failures include Windows PDF/parser and Bash migration tooling, as well as upstream route/contract tests. The full frontend test run likewise showed failures in assistant-details, input-popup, onboarding, preset-catalog, and instruction-length tests, then stopped making progress. These are unresolved validation gates, not passing full-suite results. Route-local database calls in custom modules are tracked by the architecture ratchet and must only decrease in follow-up work.

There is not yet a verified migration run on `miche-hosted`, nor a deployment
test of Pipelex/Chromium inside the Vercel container. No local PostgreSQL,
`psql`, `pg_dump`, Docker, or Podman runtime is available to exercise the
legacy-to-Mike migration on an isolated database. This is the remaining
database safety gate; do not run the migration against the live project until
a disposable/restorable copy has passed the migration checks. The Vercel
project is connected to `Guinizzelli/miche` and has
Supabase variables configured for both Production and Preview, but their
write-only values prevent confirming which Supabase project those environments
target. Custom direct MiniMax/DeepSeek model configuration and other Miche-only
workflow details still need end-to-end validation. This branch is therefore
**not production-ready**: do not apply migrations to the existing Supabase
project or deploy this integration branch to Production.
