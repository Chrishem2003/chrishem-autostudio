\set ON_ERROR_STOP 1
insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');

do $$
declare
  u uuid := '00000000-0000-0000-0000-000000000001';
  o uuid := '00000000-0000-0000-0000-000000000002';
  a uuid; b uuid; c uuid; first_end timestamptz; i int; blocked boolean;
begin
  assert (public.effective_plan(u)).plan = 'free', 'new user is free';

  -- live automation limit (free = 2)
  insert into public.automations (user_id, status) values (u, 'live') returning id into a;
  insert into public.automations (user_id, status) values (u, 'live') returning id into b;
  insert into public.automations (user_id) values (u) returning id into c;
  begin update public.automations set status='live' where id=c; blocked := false;
  exception when others then blocked := sqlerrm like 'PLAN_LIMIT%'; end;
  assert blocked, 'third live automation is refused';
  update public.automations set status='live' where id=a; -- already live: allowed

  -- run limit (free = 100); previews are not counted
  for i in 1..100 loop insert into public.run_logs (automation_id) values (a); end loop;
  begin insert into public.run_logs (automation_id) values (a); blocked := false;
  exception when others then blocked := sqlerrm like 'PLAN_LIMIT%'; end;
  assert blocked, '101st live run is refused';
  insert into public.run_logs (automation_id, is_dry_run) values (a, true);

  -- payments are idempotent and stack
  assert public.apply_billing_payment('t1', u, 'r1', 'starter', 35000, 'UGX', false), 'first apply';
  select current_period_end into first_end from public.subscriptions where user_id=u and plan='starter';
  assert not public.apply_billing_payment('t1', u, 'r1', 'starter', 35000, 'UGX', false), 'replay ignored';
  assert (select current_period_end from public.subscriptions where user_id=u and plan='starter') = first_end, 'replay adds no time';
  assert public.apply_billing_payment('t2', u, 'r2', 'starter', 35000, 'UGX', false), 'second month';
  assert (select current_period_end from public.subscriptions where user_id=u and plan='starter') = first_end + interval '1 month', 'months stack';
  assert (public.effective_plan(u)).plan = 'starter';
  insert into public.run_logs (automation_id) values (a); -- upgraded limit applies at once

  -- expiry drops back to free
  update public.subscriptions set current_period_end = now() - interval '1 day' where user_id=u;
  assert (public.effective_plan(u)).plan = 'free', 'expired is free';
  update public.subscriptions set auto_renew = true where user_id=u;
  assert (public.effective_plan(u)).plan = 'starter', 'auto-renew grace';

  -- AI allowance (free = 20 steps)
  delete from public.subscriptions where user_id=u;
  for i in 1..20 loop assert public.consume_ai_step_quota(u) is not null; end loop;
  assert public.consume_ai_step_quota(u) is null, '21st AI step refused';

  -- owner is unlimited
  insert into public.subscriptions (user_id, plan, current_period_end) values (o, 'owner', 'infinity');
  for i in 1..70 loop assert public.consume_ai_step_quota(o) is not null, 'owner has no cap'; end loop;
end $$;

-- users cannot grant themselves anything
set role authenticated;
set test.uid = '00000000-0000-0000-0000-000000000001';
do $$
declare denied int := 0;
begin
  begin insert into public.subscriptions (user_id, plan, current_period_end) values (auth.uid(), 'owner', 'infinity'); exception when insufficient_privilege then denied := denied + 1; end;
  begin update public.billing_plans set monthly_runs = null; exception when insufficient_privilege then denied := denied + 1; end;
  begin perform public.apply_billing_payment('x', auth.uid(), 'x', 'pro', 1, 'UGX', false); exception when insufficient_privilege then denied := denied + 1; end;
  begin perform public.consume_usage(auth.uid(), 'live_run', null, null); exception when insufficient_privilege then denied := denied + 1; end;
  begin insert into public.billing_payments values ('y', auth.uid(), 'y', 'pro', 1, 'UGX', now()); exception when insufficient_privilege then denied := denied + 1; end;
  assert denied = 5, 'all five self-grants are denied, got ' || denied;
end $$;
reset role;
select 'billing smoke passed' as result;
