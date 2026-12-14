-- Migration date: 2026-11-25
-- Persist sequential axis-by-axis stylistic revision runs and human selections.
create table if not exists public.style_draft_v1_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  source_draft_id uuid not null references public.style_draft_runs(id) on delete cascade,
  user_id text not null,
  user_email text,
  source_hash text not null,
  input_hash text not null,
  profile_corpus_hash text not null,
  profile_model_id text not null,
  profile_prompt_version text not null,
  model_id text not null,
  selected_axes jsonb not null check (jsonb_typeof(selected_axes) = 'array' and jsonb_array_length(selected_axes) > 0),
  emphasize_musicality boolean not null default false,
  current_pass_index integer not null default 0 check (current_pass_index >= 0),
  current_text text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'awaiting_selection', 'completed', 'failed')),
  prompt_version text not null,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists style_draft_v1_runs_project_created_idx
  on public.style_draft_v1_runs(project_id, created_at desc);

create table if not exists public.style_draft_v1_passes (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.style_draft_v1_runs(id) on delete cascade,
  axis text not null check (axis in ('vanilla', 'styleprism', 'musicalite', 'finesse_lexicale', 'interactions_stylistiques')),
  pass_index integer not null check (pass_index >= 0),
  profile_id uuid references public.style_profile_syntheses(id) on delete set null,
  input_text text,
  recipe_snapshot jsonb not null,
  authentic_examples jsonb not null default '[]'::jsonb,
  diagnosis jsonb,
  variants jsonb not null default '[]'::jsonb check (jsonb_typeof(variants) = 'array'),
  status text not null default 'queued' check (status in ('queued', 'running', 'awaiting_selection', 'completed', 'failed')),
  selected_variant_id text,
  selected_text text,
  diagnosis_input_tokens integer,
  diagnosis_output_tokens integer,
  rewrite_input_tokens integer,
  rewrite_output_tokens integer,
  input_tokens integer,
  output_tokens integer,
  duration_ms integer,
  error_code text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, pass_index),
  unique (run_id, axis),
  check ((status = 'completed' and selected_variant_id is not null and selected_text is not null and error_code is null)
    or status <> 'completed'),
  check ((status = 'failed' and error_code is not null) or status <> 'failed')
);

create index if not exists style_draft_v1_passes_run_idx
  on public.style_draft_v1_passes(run_id, pass_index);
alter table public.style_draft_v1_runs enable row level security;
alter table public.style_draft_v1_passes enable row level security;
revoke all on public.style_draft_v1_runs from anon, authenticated;
revoke all on public.style_draft_v1_passes from anon, authenticated;

insert into public.schema_migrations (filename)
values ('20261125_05_style_draft_v1.sql')
on conflict (filename) do nothing;
