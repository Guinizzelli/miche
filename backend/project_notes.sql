create table if not exists public.project_notes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id text not null,
  title text not null,
  template text not null default 'legal_memo'
    check (template = any (array['legal_memo'::text, 'synthesis'::text, 'timeline'::text])),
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

alter table public.project_notes
  add column if not exists typst_template_document_id uuid references public.documents(id) on delete set null;

alter table public.project_notes
  add column if not exists typst_source text not null default '';

alter table public.project_notes
  add column if not exists typ_storage_path text;

alter table public.project_notes
  add column if not exists pdf_storage_path text;

alter table public.project_notes
  add column if not exists model text;

alter table public.project_notes
  add column if not exists source_document_ids jsonb not null default '[]'::jsonb;

create index if not exists idx_project_notes_project
  on public.project_notes(project_id, updated_at desc);

create index if not exists idx_project_notes_user
  on public.project_notes(user_id, updated_at desc);

alter table public.project_notes enable row level security;

drop policy if exists "Users can view accessible project notes" on public.project_notes;
create policy "Users can view accessible project notes"
  on public.project_notes for select
  using (user_id = public.current_user_id_text() or public.project_is_accessible(project_id));

drop policy if exists "Users can insert their own project notes" on public.project_notes;
create policy "Users can insert their own project notes"
  on public.project_notes for insert
  with check (user_id = public.current_user_id_text() and public.project_is_accessible(project_id));

drop policy if exists "Note owners can update project notes" on public.project_notes;
create policy "Note owners can update project notes"
  on public.project_notes for update
  using (user_id = public.current_user_id_text())
  with check (user_id = public.current_user_id_text());

drop policy if exists "Note owners can delete project notes" on public.project_notes;
create policy "Note owners can delete project notes"
  on public.project_notes for delete
  using (user_id = public.current_user_id_text());

revoke all on public.project_notes from anon, authenticated;
