-- Project notes generated from project documents and optional Typst templates.
create table if not exists public.project_notes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id text not null,
  title text not null,
  template text not null default 'legal_memo'
    check (template in ('legal_memo', 'synthesis', 'timeline')),
  prompt text,
  source_document_ids jsonb not null default '[]'::jsonb,
  typst_template_document_id uuid references public.documents(id) on delete set null,
  typst_source text not null,
  pdf_storage_path text,
  typ_storage_path text,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_notes_project_updated_idx
  on public.project_notes(project_id, updated_at desc);
create index if not exists project_notes_user_updated_idx
  on public.project_notes(user_id, updated_at desc);

alter table public.project_notes enable row level security;
revoke all on public.project_notes from anon, authenticated;
