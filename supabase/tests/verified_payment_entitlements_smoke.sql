\set ON_ERROR_STOP on
begin;

do $$
declare
  v_user uuid := '00000000-0000-4000-8000-000000000044';
  v_reference text;
  v_retry_reference text;
  v_event_result text;
  v_account public.automation_billing_accounts%rowtype;
  v_ledger_count integer;
begin
  insert into auth.users(id) values (v_user);
  v_reference := public.create_automation_billing_checkout_intent(
    v_user, 'paddle', 'ci-checkout-idem-001', 'pro', 2900, 'USD', 5000,
    now() + interval '30 minutes'
  );
  v_retry_reference := public.create_automation_billing_checkout_intent(
    v_user, 'paddle', 'ci-checkout-idem-001', 'pro', 2900, 'USD', 5000,
    now() + interval '30 minutes'
  );
  if v_reference <> v_retry_reference then
    raise exception 'Checkout intent retry must return the same merchant reference';
  end if;

  begin
    perform public.create_automation_billing_checkout_intent(
      v_user, 'paddle', 'ci-checkout-idem-001', 'business', 7900, 'USD', 20000,
      now() + interval '30 minutes'
    );
    raise exception 'Reusing checkout idempotency key with different terms must fail';
  exception when sqlstate '22023' then null;
  end;

  v_event_result := public.claim_automation_payment_event(
    'paddle', 'evt-checkout-paid-001', 'transaction.completed', now(),
    repeat('d', 64), 'billing-worker', 60
  );
  if v_event_result <> 'claimed' then raise exception 'Expected payment event claim'; end if;

  begin
    perform public.apply_verified_automation_payment(
      'paddle', 'evt-checkout-paid-001', 'billing-worker', v_reference,
      'txn-autostudio-001', 2901, 'USD', 'cus-001', 'sub-001'
    );
    raise exception 'Amount mismatch must prevent payment fulfilment';
  exception when sqlstate '22023' then null;
  end;

  if not public.apply_verified_automation_payment(
    'paddle', 'evt-checkout-paid-001', 'billing-worker', v_reference,
    'txn-autostudio-001', 2900, 'USD', 'cus-001', 'sub-001'
  ) then raise exception 'Valid verified payment was not applied'; end if;

  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.plan_code <> 'pro' or v_account.subscription_status <> 'active'
     or v_account.available_credits <> 5100 or v_account.reserved_credits <> 0 then
    raise exception 'Payment did not activate the plan and grant the exact credits';
  end if;

  if (select status from public.automation_payment_provider_events
       where provider = 'paddle' and provider_event_id = 'evt-checkout-paid-001') <> 'processed' then
    raise exception 'Payment event and grant must complete atomically';
  end if;
  if (select status from public.automation_billing_checkout_intents
       where merchant_reference = v_reference) <> 'paid' then
    raise exception 'Checkout intent was not marked paid';
  end if;
  select count(*) into v_ledger_count from public.automation_credit_ledger
   where user_id = v_user and event_type = 'grant';
  if v_ledger_count <> 1 then raise exception 'Expected exactly one immutable credit grant'; end if;

  -- A second event attempting to reuse the same provider transaction is rejected.
  v_event_result := public.claim_automation_payment_event(
    'paddle', 'evt-checkout-replay-002', 'transaction.completed', now(),
    repeat('e', 64), 'billing-worker-2', 60
  );
  if v_event_result <> 'claimed' then raise exception 'Expected replay test event claim'; end if;
  begin
    perform public.apply_verified_automation_payment(
      'paddle', 'evt-checkout-replay-002', 'billing-worker-2', v_reference,
      'txn-autostudio-001', 2900, 'USD', 'cus-001', 'sub-001'
    );
    raise exception 'Transaction replay under a new event ID must fail';
  exception when sqlstate '22023' then null;
  end;

  if has_table_privilege('authenticated', 'public.automation_billing_checkout_intents', 'select')
     or has_table_privilege('authenticated', 'public.automation_billing_payment_grants', 'select') then
    raise exception 'Customer clients must not read internal checkout or grant records';
  end if;
  if has_function_privilege('authenticated',
    'public.apply_verified_automation_payment(text,text,text,text,text,bigint,text,text,text)', 'execute') then
    raise exception 'Customer clients must not apply payment grants';
  end if;
end
$$;

rollback;
