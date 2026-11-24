-- Migration date: 2026-11-25
-- Keep axis profiles grouped with the extraction run that produced them.
alter table public.style_profile_syntheses
  add column if not exists extraction_run_id uuid
  references public.style_extraction_runs(id) on delete set null;

create index if not exists style_profile_syntheses_extraction_run_idx
  on public.style_profile_syntheses(extraction_run_id, axis)
  where extraction_run_id is not null;

insert into public.schema_migrations (filename)
values ('20261125_06_style_profile_extraction_provenance.sql')
on conflict (filename) do nothing;
