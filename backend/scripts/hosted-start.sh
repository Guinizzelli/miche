#!/usr/bin/env bash
set -euo pipefail

app_dir="$(cd "$(dirname "$0")/.." && pwd)"
cd "$app_dir"

log() { printf 'miche-start: %s\n' "$*"; }
die() { log "$*" >&2; exit 1; }

export SUPABASE_URL="${SUPABASE_URL:-${NEXT_PUBLIC_SUPABASE_URL:-}}"
export SUPABASE_SECRET_KEY="${SUPABASE_SECRET_KEY:-${SUPABASE_SERVICE_ROLE_KEY:-}}"
export DATABASE_URL="${DATABASE_URL:-${POSTGRES_URL_NON_POOLING:-}}"

[ -n "$SUPABASE_URL" ] || die "Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)."
[ -n "$SUPABASE_SECRET_KEY" ] || die "Set SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)."
[ -n "$DATABASE_URL" ] || die "Set DATABASE_URL to the Supabase direct/session connection string."

case "$SUPABASE_SECRET_KEY" in
  sb_secret_*) ;;
  *.*.*)
    key_role="$(node -e 'try { process.stdout.write(JSON.parse(Buffer.from(process.argv[1].split(".")[1], "base64url").toString()).role || "") } catch {}' "$SUPABASE_SECRET_KEY")"
    [ "$key_role" = "service_role" ] || die "SUPABASE_SECRET_KEY must be a Supabase secret key or legacy service_role key, not a publishable/anon key." ;;
  *)
    die "SUPABASE_SECRET_KEY must be a Supabase secret key (sb_secret_...) or legacy service_role key." ;;
esac

case "$DATABASE_URL" in
  *:6543/* | *:6543 | *:6543\?*)
    die "DATABASE_URL uses the transaction pooler; use the direct or session connection on port 5432." ;;
esac

export MIKE_HOSTED_STARTUP_STATUS_FILE="/tmp/mike-hosted-startup-status"
rm -f "$MIKE_HOSTED_STARTUP_STATUS_FILE"
node dist/index.js &
api_pid=$!

fail_startup() {
  status=$?
  trap - ERR
  printf 'failed\n' > "$MIKE_HOSTED_STARTUP_STATUS_FILE"
  kill "$api_pid" 2>/dev/null || true
  wait "$api_pid" 2>/dev/null || true
  exit "$status"
}
trap fail_startup ERR
trap 'printf "failed\n" > "$MIKE_HOSTED_STARTUP_STATUS_FILE"; kill -TERM "$api_pid" 2>/dev/null || true; wait "$api_pid" 2>/dev/null || true; exit 143' TERM INT

psql_db() {
  PGOPTIONS="-c client_min_messages=warning" psql -d "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 "$@"
}

log "checking Supabase schema"
psql_db -v schema_file="$app_dir/schema.sql" <<'SQL'
select pg_advisory_lock(2026112001);
select to_regclass('public.user_profiles') is null as missing_profiles \gset
select to_regclass('public.projects') is null as missing_projects \gset
\if :missing_profiles
  \if :missing_projects
    \echo 'miche-start: empty database; applying schema.sql'
    begin;
    \i :schema_file
    commit;
  \else
    \echo 'miche-start: partial database detected; refusing to apply schema.sql'
    \quit 1
  \endif
\else
  \if :missing_projects
    \echo 'miche-start: partial database detected; refusing to apply schema.sql'
    \quit 1
  \endif
\endif
select (
  to_regclass('public.user_api_keys') is not null
  and to_regclass('public.documents') is not null
  and to_regclass('public.document_versions') is not null
  and to_regclass('public.workflows') is not null
  and to_regclass('public.workflow_runs') is not null
) as core_schema_ready \gset
\if :core_schema_ready
\else
  \echo 'miche-start: required application tables are missing; refusing to continue'
  \quit 1
\endif

create schema if not exists mike_deploy;
revoke all on schema mike_deploy from public, anon, authenticated, service_role;
create table if not exists mike_deploy.schema_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);
revoke all on table mike_deploy.schema_migrations from public, anon, authenticated, service_role;

grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
select has_table_privilege('service_role', 'public.workflows', 'INSERT') as workflow_insert_granted \gset
\if :workflow_insert_granted
  \echo 'miche-start: service_role can insert workflows'
\else
  \echo 'miche-start: service_role is missing INSERT privilege on public.workflows'
  \quit 1
\endif
notify pgrst, 'reload schema';
select pg_advisory_unlock(2026112001);
SQL

for migration in "$app_dir"/migrations/*.sql; do
  [ -f "$migration" ] || continue
  name="$(basename "$migration")"
  log "checking migration $name"
  psql_db -v migration_name="$name" <<SQL
select pg_advisory_lock(2026112001);
select exists (
  select 1 from mike_deploy.schema_migrations where name = :'migration_name'
) as already_applied \gset
\if :already_applied
  \echo 'miche-start: migration already applied'
\else
  begin;
  \i migrations/$name
  insert into mike_deploy.schema_migrations (name) values (:'migration_name');
  commit;
  \echo 'miche-start: migration applied'
\endif
select pg_advisory_unlock(2026112001);
SQL
done

printf 'ready\n' > "$MIKE_HOSTED_STARTUP_STATUS_FILE"
trap - ERR
log "database initialization complete; API is ready on port ${PORT:-80}"
wait "$api_pid"
