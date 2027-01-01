begin;

do $$
declare
  v_user uuid := 'f6b2c3d4-5e6f-4a7b-8c9d-1e2f3a4b5c6d';
  v_reference text;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_credits bigint;
  v_claim record;
begin
  insert into auth.users(id) values (v_user);
  v_reference := public.create_automation_billing_checkout_intent(
    v_user, 'paddle', 'failed-renewal-checkout-001', 'pro', 2900, 'USD', 5000,
    now() + interval '30 minutes'
  );

  if public.claim_automation_payment_event(
    'paddle', 'evt-failed-renewal-checkout-001', 'transaction.completed',
    now(), repeat('a', 64), 'checkout-worker', 120
  ) <> 'claimed' then
    raise exception 'Could not claim initial checkout event';
  end if;

  if not public.apply_verified_automation_payment(
    'paddle', 'evt-failed-renewal-checkout-001', 'checkout-worker',
    v_reference, 'txn-failed-renewal-initial-001', 2900, 'USD',
    'ctm-failed-renewal-001', 'sub-failed-renewal-001'
  ) then
    raise exception 'Initial checkout activation failed';
  end if;

  select period_started_at, period_ends_at, available_credits
    into v_period_start, v_period_end, v_credits
    from public.automation_billing_accounts where user_id = v_user;

  if public.claim_automation_payment_event(
    'paddle', 'evt-failed-renewal-001', 'transaction.past_due',
    now() + interval '2 minutes', repeat('b', 64), 'webhook-intake', 120
  ) <> 'claimed' then
    raise exception 'Could not claim failed renewal event into inbox';
  end if;

  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-failed-renewal-001', 'webhook-intake',
    jsonb_build_object(
      'eventType', 'transaction.past_due',
      'transaction', jsonb_build_object(
        'id', 'txn-failed-renewal-001',
        'merchantReference', null,
        'amountMinor', '2900',
        'currency', 'USD',
        'customerId', 'ctm-failed-renewal-001',
        'subscriptionId', 'sub-failed-renewal-001'
      )
    )
  ) then
    raise exception 'Could not store failed renewal facts';
  end if;

  select * into v_claim
    from public.claim_next_automation_subscription_event('failed-renewal-worker', 120);
  if v_claim.provider_event_id <> 'evt-failed-renewal-001'
     or v_claim.event_type <> 'transaction.past_due'
     or v_claim.provider_subscription_id <> 'sub-failed-renewal-001'
     or v_claim.provider_customer_id <> 'ctm-failed-renewal-001' then
    raise exception 'Failed renewal event was not routed to subscription recovery';
  end if;

  -- The worker's authoritative Paddle lookup supplies this state. The SQL
  -- transition updates status only; it must never mint credits or extend dates.
  if not public.apply_automation_provider_subscription_event(
    'paddle', 'evt-failed-renewal-001', 'failed-renewal-worker',
    'sub-failed-renewal-001', 'past_due', 'pro',
    v_period_start, v_period_end, false, null,
    now() + interval '2 minutes', 'ctm-failed-renewal-001'
  ) then
    raise exception 'Past-due subscription state was not applied';
  end if;

  if (select subscription_status from public.automation_billing_accounts where user_id = v_user)
       <> 'past_due' then
    raise exception 'Failed renewal did not mark billing account past_due';
  end if;
  if (select period_ends_at from public.automation_billing_accounts where user_id = v_user)
       <> v_period_end then
    raise exception 'Failed renewal incorrectly extended paid access';
  end if;
  if (select available_credits from public.automation_billing_accounts where user_id = v_user)
       <> v_credits then
    raise exception 'Failed renewal incorrectly granted credits';
  end if;
  if (select status from public.automation_payment_provider_events
       where provider = 'paddle' and provider_event_id = 'evt-failed-renewal-001')
       <> 'processed' then
    raise exception 'Failed renewal event was not completed after authoritative sync';
  end if;
end
$$;

rollback;
