-- Minimal Supabase-like schema for testing the billing migration on plain Postgres.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table public.automations (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null default 'draft');
create table public.run_logs (id uuid primary key default gen_random_uuid(), automation_id uuid not null, is_dry_run boolean not null default false);
create table public.ai_usage (id uuid primary key default gen_random_uuid(), user_id uuid not null, task text not null, tokens int not null default 0, created_at timestamptz not null default now());
