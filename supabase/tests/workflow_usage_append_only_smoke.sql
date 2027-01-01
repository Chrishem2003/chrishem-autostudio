-- Structural smoke test for the append-only usage ledger guard.
-- Run after 20270101110000_workflow_usage_ledger.sql and
-- 20270101120000_workflow_usage_append_only.sql have been applied.
do $$
declare
  trigger_enabled boolean;
  trigger_events text;
  function_security_definer boolean;
  function_search_path text;
begin
  select t.tgenabled <> 'D',
         pg_get_triggerdef(t.oid)
    into trigger_enabled, trigger_events
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'workflow_usage_events'
    and t.tgname = 'workflow_usage_events_append_only'
    and not t.tgisinternal;

  if trigger_enabled is distinct from true then
    raise exception 'append-only trigger is missing or disabled';
  end if;
  if trigger_events not ilike '%BEFORE UPDATE OR DELETE%' then
    raise exception 'append-only trigger does not cover UPDATE and DELETE';
  end if;

  select p.prosecdef, p.proconfig::text
    into function_security_definer, function_search_path
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'reject_workflow_usage_event_mutation';

  if function_security_definer is distinct from true then
    raise exception 'append-only trigger function must be SECURITY DEFINER';
  end if;
  if function_search_path not like '%search_path=pg_catalog, public%' then
    raise exception 'append-only trigger function must pin its search_path';
  end if;
end;
$$;
