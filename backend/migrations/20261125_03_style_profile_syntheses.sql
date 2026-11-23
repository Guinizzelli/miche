-- Migration date: 2026-11-25
-- Persist one evidence-bounded synthesis per axis and corpus/model/prompt input.
alter table public.style_extraction_runs
  add column if not exists corpus_hash text;

create table if not exists public.style_profile_syntheses (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  corpus_hash text not null,
  axis text not null check (axis in ('vanilla', 'styleprism', 'musicalite', 'finesse_lexicale', 'interactions_stylistiques')),
  user_id text not null,
  user_email text,
  model_id text not null,
  prompt_version text not null,
  input_hash text not null,
  input_data jsonb not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  raw_result text,
  parsed_result jsonb,
  parse_status text not null default 'not_attempted' check (parse_status in ('not_attempted', 'valid', 'invalid')),
  parse_error_code text,
  input_tokens integer,
  output_tokens integer,
  duration_ms integer,
  error_code text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, corpus_hash, axis, model_id, prompt_version, input_hash),
  check (
    (parse_status = 'not_attempted' and parsed_result is null and parse_error_code is null)
    or (parse_status = 'valid' and parsed_result is not null and parse_error_code is null)
    or (parse_status = 'invalid' and parsed_result is null
      and parse_error_code in ('invalid_json', 'invalid_schema', 'unknown_evidence_ref'))
  ),
  check ((status = 'completed' and raw_result is not null and error_code is null)
    or status <> 'completed')
);

create index if not exists style_profile_syntheses_project_corpus_idx
  on public.style_profile_syntheses(project_id, corpus_hash, axis);
alter table public.style_profile_syntheses enable row level security;
revoke all on public.style_profile_syntheses from anon, authenticated;

insert into public.schema_migrations (filename)
values ('20261125_03_style_profile_syntheses.sql')
on conflict (filename) do nothing;
