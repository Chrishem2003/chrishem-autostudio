-- Smoke test for the append-only usage ledger guard.
-- Run after 20270101110000_workflow_usage_ledger.sql and
-- 20270101120000_workflow_usage_append_only.sql have been applied.
do $$
declare
  trigger_enabled boolean;
  trigger_covers_update_delete boolean;
  function_security_definer boolean;
  function_search_path text;
  update_rejected boolean := false;
  delete_rejected boolean := false;
  test_user uuid := '00000000-0000-4000-8000-000000000031';
  test_automation uuid := '00000000-0000-4000-8000-000000000032';
  test_run uuid := '00000000-0000-4000-8000-000000000033';
begin
  select t.tgenabled <> 'D',
         (t.tgtype & 2) = 2 and (t.tgtype & 16) = 16 and (t.tgtype & 8) = 8
    into trigger_enabled, trigger_covers_update_delete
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
  if trigger_covers_update_delete is distinct from true then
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

  -- Exercise both prohibited operations against a real ledger row. The
  -- trigger's SQLSTATE is intentionally distinct from this test's own errors.
  insert into auth.users(id) values (test_user);
  insert into public.automations(id, user_id, status)
    values (test_automation, test_user, 'draft');
  insert into public.run_logs(id, automation_id, status)
    values (test_run, test_automation, 'success');
  insert into public.workflow_usage_events(
    run_id, execution_job_id, automation_id, user_id, trigger_type,
    run_status, steps_attempted, steps_succeeded, steps_failed, metered_units, duration_ms
  ) values (
    test_run, null, test_automation, test_user, 'manual',
    'success', 1, 1, 0, 1, 25
  );

  begin
    update public.workflow_usage_events
       set metered_units = 2
     where run_id = test_run;
  exception when sqlstate '55000' then
    update_rejected := true;
  end;
  if not update_rejected then
    raise exception 'usage ledger UPDATE was not rejected';
  end if;

  begin
    delete from public.workflow_usage_events where run_id = test_run;
  exception when sqlstate '55000' then
    delete_rejected := true;
  end;
  if not delete_rejected then
    raise exception 'usage ledger DELETE was not rejected';
  end if;
end;
$$;
