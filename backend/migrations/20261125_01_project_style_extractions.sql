-- Migration date: 2026-11-25
-- Persist independent qualitative style-analysis runs and phonetic artifacts.
create table if not exists public.style_extraction_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id text not null,
  user_email text,
  selected_axes jsonb not null,
  model_id text not null,
  model_parameters jsonb not null default '{}'::jsonb,
  prompt_version text not null,
  vanilla_repetitions integer not null default 1 check (vanilla_repetitions between 1 and 4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists style_extraction_runs_project_created_idx
  on public.style_extraction_runs(project_id, created_at desc);
create index if not exists style_extraction_runs_user_created_idx
  on public.style_extraction_runs(user_id, created_at desc);

create table if not exists public.style_phonetic_artifacts (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  document_version_id uuid not null references public.document_versions(id) on delete cascade,
  engine_version text not null,
  status text not null check (status in ('ready', 'failed')),
  data jsonb,
  duration_ms integer,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (document_id, document_version_id, engine_version),
  check ((status = 'ready' and data is not null and error_code is null)
    or (status = 'failed' and data is null and error_code is not null))
);

create table if not exists public.style_extraction_results (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.style_extraction_runs(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  document_version_id uuid not null references public.document_versions(id) on delete cascade,
  axis text not null check (axis in ('vanilla', 'styleprism', 'musicalite', 'finesse_lexicale', 'interactions_stylistiques')),
  repetition integer not null default 1 check (repetition > 0),
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  model_id text not null,
  model_parameters jsonb not null default '{}'::jsonb,
  prompt_version text not null,
  phonetic_artifact_id uuid references public.style_phonetic_artifacts(id) on delete set null,
  phonetic_status text not null default 'not_required' check (phonetic_status in ('not_required', 'pending', 'ready', 'unavailable')),
  raw_result text,
  input_tokens integer,
  output_tokens integer,
  cost_usd numeric(14, 8),
  cost_status text not null default 'unavailable' check (cost_status in ('unavailable', 'estimated', 'provider_reported')),
  duration_ms integer,
  error_code text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, document_id, document_version_id, axis, repetition),
  check ((status = 'completed' and raw_result is not null and error_code is null)
    or (status <> 'completed'))
);

create index if not exists style_extraction_results_run_created_idx
  on public.style_extraction_results(run_id, created_at);
create index if not exists style_extraction_results_doc_version_idx
  on public.style_extraction_results(document_id, document_version_id);

alter table public.style_extraction_runs enable row level security;
alter table public.style_phonetic_artifacts enable row level security;
alter table public.style_extraction_results enable row level security;
revoke all on public.style_extraction_runs from anon, authenticated;
revoke all on public.style_phonetic_artifacts from anon, authenticated;
revoke all on public.style_extraction_results from anon, authenticated;

insert into public.schema_migrations (filename)
values ('20261125_01_project_style_extractions.sql')
on conflict (filename) do nothing;
