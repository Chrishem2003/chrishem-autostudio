\set ON_ERROR_STOP 1
insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
update public.billing_plans set paddle_price_id = 'pri_' || plan where purchasable;
update public.credit_packs set paddle_price_id = 'pri_boost';

do $$
declare
  u uuid := '00000000-0000-0000-0000-000000000001';
  o uuid := '00000000-0000-0000-0000-000000000002';
  a uuid; c uuid; r uuid; i int; blocked boolean;
  end1 timestamptz := now() + interval '1 month';
  bal public.ai_wallets;
begin
  -- live automation and run limits (free = 2 and 100)
  insert into public.automations (user_id, status) values (u, 'live') returning id into a;
  insert into public.automations (user_id, status) values (u, 'live');
  insert into public.automations (user_id) values (u) returning id into c;
  begin update public.automations set status='live' where id=c; blocked := false;
  exception when others then blocked := sqlerrm like 'PLAN_LIMIT%'; end;
  assert blocked, 'third live automation is refused';
  for i in 1..100 loop insert into public.run_logs (automation_id) values (a); end loop;
  begin insert into public.run_logs (automation_id) values (a); blocked := false;
  exception when others then blocked := sqlerrm like 'PLAN_LIMIT%'; end;
  assert blocked, '101st live run is refused';

  -- free credits: 50 a month, reserve then settle
  assert public.reserve_ai_credits(u, 51, null, null) is null, 'cannot reserve more than you have';
  r := public.reserve_ai_credits(u, 40, null, null);
  assert r is not null;
  assert public.reserve_ai_credits(u, 20, null, null) is null, 'reservations are held';
  perform public.settle_ai_credits(r, 5);
  perform public.settle_ai_credits(r, 0); -- second settle does nothing
  select * into bal from public.ai_wallets where user_id=u;
  assert bal.plan_credits = 45, 'unused credits returned once, got ' || bal.plan_credits;
  assert public.reserve_ai_credits(u, 30, null, 20) is null, 'free daily cap';
  assert public.reserve_ai_credits(u, 30, 20, null) is null, 'platform daily cap';

  -- payments: idempotent, credits only from money
  assert public.apply_paddle_payment('t0', u, 'pri_nope', 12, 'USD', end1, 'sub_1', 'ctm_1') = 'unknown_price';
  assert public.apply_paddle_payment('t1', u, 'pri_starter', 12, 'USD', end1, 'sub_1', 'ctm_1') = 'applied';
  assert public.apply_paddle_payment('t1', u, 'pri_starter', 12, 'USD', end1, 'sub_1', 'ctm_1') = 'duplicate';
  assert (public.effective_plan(u)).plan = 'starter';
  select * into bal from public.ai_wallets where user_id=u;
  assert bal.plan_credits = 3000, 'allowance granted, free leftovers dropped';
  r := public.reserve_ai_credits(u, 1000, null, null);
  perform public.settle_ai_credits(r, 1000);
  -- renewal (user id found through the subscription) resets rather than stacks
  assert public.apply_paddle_payment('t2', null, 'pri_starter', 12, 'USD', end1 + interval '1 month', 'sub_1', 'ctm_1') = 'applied';
  assert (select plan_credits from public.ai_wallets where user_id=u) = 3000, 'renewal resets';
  -- upgrade keeps paid leftovers
  assert public.apply_paddle_payment('t3', u, 'pri_pro', 39, 'USD', end1, 'sub_2', 'ctm_1') = 'applied';
  assert (select plan_credits from public.ai_wallets where user_id=u) = 15000, 'upgrade adds';
  -- top-up and refunds
  assert public.apply_paddle_payment('t4', u, 'pri_boost', 10, 'USD', null, null, 'ctm_1') = 'applied';
  assert (select topup_credits from public.ai_wallets where user_id=u) = 5000;
  r := public.reserve_ai_credits(u, 16000, null, null); -- spans plan and top-up
  perform public.settle_ai_credits(r, 14000);
  select * into bal from public.ai_wallets where user_id=u;
  assert bal.plan_credits = 1000 and bal.topup_credits = 5000, 'refund goes back where it came from';
  perform public.apply_paddle_refund('t4');
  perform public.apply_paddle_refund('t4');
  assert (select topup_credits from public.ai_wallets where user_id=u) = 0;
  perform public.apply_paddle_refund('t3');
  assert (public.effective_plan(u)).plan = 'starter', 'refunded plan removed';
  assert (select plan_credits from public.ai_wallets where user_id=u) = 0;

  -- owner: no personal limit, platform cap still applies
  insert into public.subscriptions (user_id, plan, current_period_end) values (o, 'owner', 'infinity');
  assert public.reserve_ai_credits(o, 100000, null, null) is not null;
end $$;

set role authenticated;
set test.uid = '00000000-0000-0000-0000-000000000001';
do $$
declare denied int := 0;
begin
  begin insert into public.subscriptions (user_id, plan, current_period_end) values (auth.uid(), 'owner', 'infinity'); exception when insufficient_privilege then denied := denied + 1; end;
  begin update public.ai_wallets set topup_credits = 999999; exception when insufficient_privilege then denied := denied + 1; end;
  begin update public.billing_plans set ai_credits = 999999; exception when insufficient_privilege then denied := denied + 1; end;
  begin perform public.apply_paddle_payment('x', auth.uid(), 'pri_pro', 1, 'USD', null, null, null); exception when insufficient_privilege then denied := denied + 1; end;
  begin perform public.settle_ai_credits(gen_random_uuid(), 0); exception when insufficient_privilege then denied := denied + 1; end;
  begin perform public.reserve_ai_credits(auth.uid(), 1, null, null); exception when insufficient_privilege then denied := denied + 1; end;
  assert denied = 6, 'all self-grants are denied, got ' || denied;
end $$;
reset role;
select 'billing smoke passed' as result;
