-- Migration date: 2026-11-25
-- Preserve semantic V0 drafts and their immutable source input.
create table if not exists public.style_draft_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id text not null,
  user_email text,
  mode text not null check (mode in ('instruction', 'draft')),
  original_input text not null,
  input_hash text not null,
  v0_text text,
  content_constraints jsonb not null default '[]'::jsonb,
  uncertainties jsonb not null default '[]'::jsonb,
  model_id text,
  prompt_version text not null,
  status text not null check (status in ('completed', 'failed')),
  raw_result text,
  input_tokens integer,
  output_tokens integer,
  duration_ms integer not null default 0,
  error_code text,
  created_at timestamptz not null default now(),
  check ((status = 'completed' and v0_text is not null and error_code is null)
    or (status = 'failed' and v0_text is null and error_code is not null)),
  check ((mode = 'draft' and v0_text = original_input and model_id is null and raw_result is null)
    or mode = 'instruction')
);

create index if not exists style_draft_runs_project_created_idx
  on public.style_draft_runs(project_id, created_at desc);
alter table public.style_draft_runs enable row level security;
revoke all on public.style_draft_runs from anon, authenticated;

insert into public.schema_migrations (filename)
values ('20261125_04_style_draft_v0.sql')
on conflict (filename) do nothing;
