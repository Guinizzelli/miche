# Hosted Deployment (Vercel + Supabase)

Miche now has a first hosted deployment foundation. The web app and API are
configured as Vercel services; the API image includes Node, LibreOffice,
Chromium, Pipelex 0.29.0, and Docwow 1.0.2. API calls use the same-origin
`/api` path in production. The API handles Canvas runs directly, so this
configuration does not add a separate worker.

The deployment still needs to be configured and smoke-tested in a Vercel
project. Docker is used by Vercel to build the API image; it is not required on
the developer's machine to use the hosted app. On startup, the API safely
initializes an empty Supabase database and applies pending tracked migrations.

## Before Deploying

1. Import `Guinizzelli/miche` into Vercel and use the repository root. The
   deployment configuration currently enables only the `main` branch.
2. Enable Vercel Services/container builds for the project. The API service is
   built from `backend/Dockerfile`.
3. Create a dedicated Supabase project for this deployment. Do not point a test
   deployment at production data.
4. Set `DATABASE_URL` on the API service to the Supabase direct or session
   connection string on port 5432. Do not use the transaction pooler (6543).
   The API binds Vercel's numeric `PORT` immediately, then initializes the
   database before serving application requests. The startup script applies
   `backend/schema.sql` only if both core tables are absent; it refuses to
   bootstrap a partially initialized database.
5. In Supabase Storage, create a **private** bucket named `miche-files`. The
   API accesses it with `SUPABASE_SECRET_KEY`; do not expose that key to the
   browser. The bucket name can be changed with `SUPABASE_STORAGE_BUCKET`.

## Environment Variables

Set the values for the Vercel production environment. Public Supabase values
belong to the web service; secret keys belong only to the API service.

Web service:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY`

The production API base defaults to `/api`; set
`NEXT_PUBLIC_API_BASE_URL=/api` explicitly if desired.

API service:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (never expose this as a `NEXT_PUBLIC_` variable)
- `DATABASE_URL` (Supabase direct/session connection, port 5432; keep private)
- `SUPABASE_STORAGE_BUCKET` (optional; defaults to `miche-files`)
- `USER_API_KEYS_ENCRYPTION_SECRET` (stable secret; do not rotate after users save provider keys)
- `DOWNLOAD_SIGNING_SECRET` (stable random secret)
- `FRONTEND_URL` set to the deployed app origin (for example,
  `https://miche.example.com`); the API uses it to allow browser requests

Provider API keys can be entered in the app's model settings. Server-level
keys such as `OPENAI_API_KEY` can also be configured on Vercel when needed.
Pipelex uses the OpenAI key selected for the user/run, and its CLI is installed
inside the API image rather than expected in a repository `.venv`.

## Supabase Auth

Set the project's Site URL to the deployed Miche origin and add that origin to
the allowed redirect URLs under Authentication URL Configuration. Configure
SMTP before relying on email confirmation for sign-up.

## Smoke Test

After deployment, verify in order:

1. `/health` on the API service returns `{ "ok": true }` (through `/api/health`).
2. Sign-in works and the app can load projects.
3. Upload and download a document to verify the private Supabase Storage bucket.
4. Run a basic Canvas workflow, then a Pipelex Canvas workflow.
5. Generate and download an HTML-to-PDF result to verify Chromium and margins.

## Current Limits

- Existing installations receive only the versioned, idempotent migrations
  in `backend/migrations`; new schema changes must be added there.
- Supabase Storage's free plan has a limited storage quota and per-file upload
  limit; check the project's current plan before storing larger files.
- A production Vercel build and end-to-end run still need verification in the
  target Vercel account. Local Docker is not available in this environment.
- Local development continues to use the existing launcher and local
  environment files; the hosted setup is an alternative, not a replacement for
  those tools.
