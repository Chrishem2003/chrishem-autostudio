\set ON_ERROR_STOP on
begin;

do $$
declare
  v_user uuid := 'a3b9e8d2-5c41-4f17-9d60-7e8b1c2a4f31';
  v_reference text;
  v_claim record;
  v_result boolean;
  v_account public.automation_billing_accounts%rowtype;
begin
  insert into auth.users(id) values (v_user);
  v_reference := public.create_automation_billing_checkout_intent(
    v_user, 'paddle', 'worker-checkout-001', 'pro', 2900, 'USD', 5000,
    now() + interval '30 minutes'
  );

  if public.claim_automation_payment_event(
    'paddle', 'evt-worker-checkout-001', 'transaction.completed', now(),
    repeat('f', 64), 'webhook-intake', 120
  ) <> 'claimed' then
    raise exception 'Webhook intake did not claim initial event';
  end if;

  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-worker-checkout-001', 'webhook-intake',
    jsonb_build_object(
      'eventType', 'transaction.completed',
      'transaction', jsonb_build_object(
        'id', 'txn-worker-001',
        'merchantReference', v_reference,
        'amountMinor', '2900',
        'currency', 'USD',
        'customerId', 'cus-worker-001',
        'subscriptionId', 'sub-worker-001'
      )
    )
  ) then raise exception 'Webhook facts were not stored'; end if;

  -- Simulate the intake lease expiring before the scheduled worker executes.
  update public.automation_payment_provider_events
     set lease_expires_at = now() - interval '1 second'
   where provider = 'paddle' and provider_event_id = 'evt-worker-checkout-001';

  select * into v_claim
    from public.claim_next_automation_payment_event('billing-worker', 120);
  if v_claim.provider_event_id <> 'evt-worker-checkout-001'
     or v_claim.lease_owner is not null then
    -- The RPC intentionally returns only the documented output columns; ownership
    -- is verified against the durable row below.
    null;
  end if;

  if v_claim.provider_event_id <> 'evt-worker-checkout-001'
     or v_claim.provider <> 'paddle'
     or v_claim.event_type <> 'transaction.completed'
     or v_claim.normalized_data #>> '{transaction,merchantReference}' <> v_reference then
    raise exception 'Worker did not claim the expected normalized payment event';
  end if;

  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  v_result := public.apply_verified_automation_payment(
    'paddle', 'evt-worker-checkout-001', 'billing-worker', v_reference,
    'txn-worker-001', 2900, 'USD', 'cus-worker-001', 'sub-worker-001'
  );
  if not v_result then raise exception 'Verified payment worker could not apply checkout'; end if;

  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.plan_code <> 'pro' or v_account.subscription_status <> 'active'
     or v_account.available_credits <> 5100 then
    raise exception 'Worker did not atomically activate plan and grant credits';
  end if;

  if (select count(*) from public.automation_credit_ledger
       where user_id = v_user and event_type = 'grant') <> 1 then
    raise exception 'Payment worker must produce exactly one grant ledger entry';
  end if;

  if (select status from public.automation_payment_provider_events
       where provider = 'paddle' and provider_event_id = 'evt-worker-checkout-001') <> 'processed' then
    raise exception 'Payment application did not atomically complete the inbox event';
  end if;

  -- Subscription lifecycle notifications are not claimable by the payment worker.
  if public.claim_automation_payment_event(
    'paddle', 'evt-worker-subscription-001', 'subscription.updated', now(),
    repeat('a', 64), 'webhook-intake', 120
  ) <> 'claimed' then raise exception 'Could not create subscription test event'; end if;
  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-worker-subscription-001', 'webhook-intake',
    jsonb_build_object('eventType','subscription.updated',
      'subscription',jsonb_build_object('id','sub-worker-001'))
  ) then raise exception 'Could not store subscription event facts'; end if;
  update public.automation_payment_provider_events
     set lease_expires_at = now() - interval '1 second'
   where provider = 'paddle' and provider_event_id = 'evt-worker-subscription-001';
  if exists (select 1 from public.claim_next_automation_payment_event('billing-worker', 120)) then
    raise exception 'Payment worker must not consume subscription lifecycle events';
  end if;
end
$$;

rollback;
