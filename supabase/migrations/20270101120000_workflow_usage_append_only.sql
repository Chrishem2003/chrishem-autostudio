-- Enforce the usage ledger's append-only contract at the database boundary.
-- This protects financial evidence from accidental UPDATE/DELETE operations,
-- including operations issued through the service-role application client.

create or replace function public.reject_workflow_usage_event_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  raise exception 'workflow_usage_events is append-only; % is not permitted', tg_op
    using errcode = '55000';
end;
$$;

revoke all on function public.reject_workflow_usage_event_mutation() from public, anon, authenticated;
grant execute on function public.reject_workflow_usage_event_mutation() to service_role;

drop trigger if exists workflow_usage_events_append_only on public.workflow_usage_events;
create trigger workflow_usage_events_append_only
  before update or delete on public.workflow_usage_events
  for each row
  execute function public.reject_workflow_usage_event_mutation();

comment on function public.reject_workflow_usage_event_mutation() is
  'Rejects mutation of workflow usage facts so the ledger remains append-only.';
