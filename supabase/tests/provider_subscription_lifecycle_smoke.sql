\set ON_ERROR_STOP on
begin;

do $$
declare
  v_user uuid := 'b1e8d9c0-2a4f-4d81-9a23-81c5b1a7f011';
  v_reference text;
  v_result text;
  v_applied boolean;
  v_account public.automation_billing_accounts%rowtype;
  v_subscription public.automation_provider_subscriptions%rowtype;
begin
  insert into auth.users(id) values (v_user);
  v_reference := public.create_automation_billing_checkout_intent(
    v_user, 'paddle', 'ci-subscription-start-001', 'pro', 2900, 'USD', 5000,
    now() + interval '30 minutes'
  );

  v_result := public.claim_automation_payment_event(
    'paddle', 'evt-subscription-initial-payment', 'transaction.completed', now(),
    repeat('1', 64), 'billing-worker', 60
  );
  if v_result <> 'claimed' then raise exception 'Expected initial payment event claim'; end if;
  if not public.apply_verified_automation_payment(
    'paddle', 'evt-subscription-initial-payment', 'billing-worker', v_reference,
    'txn-subscription-initial', 2900, 'USD', 'cus-subscription-001', 'sub-autostudio-001'
  ) then raise exception 'Initial verified payment did not activate'; end if;

  select * into v_subscription from public.automation_provider_subscriptions
   where provider = 'paddle' and provider_subscription_id = 'sub-autostudio-001';
  if not found or v_subscription.user_id <> v_user or v_subscription.status <> 'active' then
    raise exception 'Paid checkout must establish immutable provider subscription ownership';
  end if;

  v_result := public.claim_automation_payment_event(
    'paddle', 'evt-subscription-past-due-newer', 'subscription.past_due', now(),
    repeat('2', 64), 'billing-worker', 60
  );
  if v_result <> 'claimed' then raise exception 'Expected past due event claim'; end if;
  v_applied := public.apply_automation_provider_subscription_event(
    'paddle', 'evt-subscription-past-due-newer', 'billing-worker',
    'sub-autostudio-001', 'past_due', 'pro',
    now() - interval '1 day', now() + interval '29 days',
    false, null, now() + interval '2 minutes', 'cus-subscription-001'
  );
  if not v_applied then raise exception 'Newer past-due event should apply'; end if;
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.subscription_status <> 'past_due' then
    raise exception 'Past-due state must reach the billing entitlement account';
  end if;

  v_result := public.claim_automation_payment_event(
    'paddle', 'evt-subscription-stale-active', 'subscription.updated', now(),
    repeat('3', 64), 'billing-worker', 60
  );
  if v_result <> 'claimed' then raise exception 'Expected stale event claim'; end if;
  v_applied := public.apply_automation_provider_subscription_event(
    'paddle', 'evt-subscription-stale-active', 'billing-worker',
    'sub-autostudio-001', 'active', 'pro',
    now() - interval '1 day', now() + interval '29 days',
    false, null, now() + interval '1 minute', 'cus-subscription-001'
  );
  if v_applied then raise exception 'Older provider event must not revert newer subscription state'; end if;
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.subscription_status <> 'past_due' then
    raise exception 'Stale event changed the effective subscription state';
  end if;

  v_result := public.claim_automation_payment_event(
    'paddle', 'evt-subscription-cancel-scheduled', 'subscription.updated', now(),
    repeat('4', 64), 'billing-worker', 60
  );
  if v_result <> 'claimed' then raise exception 'Expected scheduled cancellation event claim'; end if;
  v_applied := public.apply_automation_provider_subscription_event(
    'paddle', 'evt-subscription-cancel-scheduled', 'billing-worker',
    'sub-autostudio-001', 'canceled', 'pro',
    now() - interval '1 day', now() + interval '29 days',
    true, now() + interval '29 days', now() + interval '3 minutes',
    'cus-subscription-001'
  );
  if not v_applied then raise exception 'Scheduled cancellation event should apply'; end if;
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.subscription_status <> 'active' then
    raise exception 'End-of-period cancellation must preserve access until its effective date';
  end if;

  if (select count(*) from public.automation_provider_subscription_events
       where provider = 'paddle' and provider_subscription_id = 'sub-autostudio-001') <> 3 then
    raise exception 'Expected an audit record for each applied or ignored subscription event';
  end if;
  if has_table_privilege('authenticated', 'public.automation_provider_subscriptions', 'select')
     or has_table_privilege('authenticated', 'public.automation_provider_subscription_events', 'select') then
    raise exception 'Customer clients must not read internal provider subscription state';
  end if;
  if has_function_privilege('authenticated',
    'public.apply_automation_provider_subscription_event(text,text,text,text,text,text,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone,timestamp with time zone,text)', 'execute') then
    raise exception 'Customer clients must not apply provider subscription events';
  end if;
end
$$;

rollback;
