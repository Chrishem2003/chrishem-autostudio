-- Protect usage facts from direct application mutation.
-- Referential cascades remain governed by the foreign-key retention policy so
-- deleting an automation/account does not unexpectedly fail due to this guard.

create or replace function public.reject_workflow_usage_event_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  -- PostgreSQL invokes referential actions through nested trigger execution.
  -- Allow those explicit FK cleanup operations; block direct UPDATE/DELETE
  -- statements against the ledger itself.
  if pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  raise exception 'workflow_usage_events is append-only for direct writes; % is not permitted', tg_op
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
  'Rejects direct UPDATE/DELETE against workflow usage facts while allowing declared foreign-key referential actions.';
