-- Gallery columns (previously only in drizzle/migrations).
-- The gallery is served by the server, which strips step settings. Direct public reads would
-- expose flow_json (webhook URLs, recipients), so no public policy is created.
alter table public.automations
  add column if not exists is_published boolean not null default false,
  add column if not exists published_at timestamptz,
  add column if not exists remix_count integer not null default 0;
drop policy if exists automations_public_read on public.automations;
revoke select on public.automations from anon;
