-- Miche Canvas flow support on the Mike workflow catalog.
alter table public.workflows
  add column if not exists flow_config jsonb;

create table if not exists public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  user_id text not null,
  project_id uuid references public.projects(id) on delete set null,
  model text not null,
  status text not null default 'draft'
    check (status in ('draft', 'running', 'completed', 'failed')),
  inputs jsonb not null default '{}'::jsonb,
  outputs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_workflow_runs_workflow
  on public.workflow_runs(workflow_id, created_at desc);
create index if not exists idx_workflow_runs_user
  on public.workflow_runs(user_id, created_at desc);

create table if not exists public.docx_analysis_templates (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  title text not null,
  description text not null default '',
  kind text not null default 'custom_analysis',
  schema_json jsonb not null default '{}'::jsonb,
  template_mthds text not null default '',
  render_config jsonb not null default '{}'::jsonb,
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_docx_analysis_templates_user
  on public.docx_analysis_templates(user_id, updated_at desc);

alter table public.workflow_runs enable row level security;
alter table public.docx_analysis_templates enable row level security;
revoke all on public.workflow_runs from anon, authenticated;
revoke all on public.docx_analysis_templates from anon, authenticated;
