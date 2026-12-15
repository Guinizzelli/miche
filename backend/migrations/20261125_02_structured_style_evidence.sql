-- Migration date: 2026-11-25
-- Store source hashes and server-verified structured style observations.
alter table public.style_extraction_results
  add column if not exists input_hash text,
  add column if not exists parsed_result jsonb,
  add column if not exists parse_status text not null default 'not_attempted',
  add column if not exists parse_error_code text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.style_extraction_results'::regclass
      and conname = 'style_extraction_results_parse_status_check'
  ) then
    alter table public.style_extraction_results
      add constraint style_extraction_results_parse_status_check
      check (parse_status in ('not_attempted', 'valid', 'invalid'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.style_extraction_results'::regclass
      and conname = 'style_extraction_results_parse_payload_check'
  ) then
    alter table public.style_extraction_results
      add constraint style_extraction_results_parse_payload_check
      check (
        (parse_status = 'not_attempted' and parsed_result is null and parse_error_code is null)
        or (parse_status = 'valid' and parsed_result is not null and parse_error_code is null)
        or (parse_status = 'invalid' and parsed_result is null
          and parse_error_code in ('invalid_json', 'invalid_schema', 'unverified_excerpt'))
      );
  end if;
end $$;

insert into public.schema_migrations (filename)
values ('20261125_02_structured_style_evidence.sql')
on conflict (filename) do nothing;
