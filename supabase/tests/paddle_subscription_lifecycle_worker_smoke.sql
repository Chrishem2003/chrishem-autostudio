\\set ON_ERROR_STOP on
begin;

do $$
declare
  v_user uuid := 'c7a1b2d3-4e5f-4a6b-8c9d-0e1f2a3b4c5d';
  v_reference text;
  v_claim record;
  v_applied boolean;
begin
  insert into auth.users(id) values (v_user);
  v_reference := public.create_automation_billing_checkout_intent(
    v_user, 'paddle', 'lifecycle-worker-checkout-001', 'pro', 2900, 'USD', 5000,
    now() + interval '30 minutes'
  );

  if public.claim_automation_payment_event(
    'paddle', 'evt-lifecycle-worker-checkout-001', 'transaction.completed', now(),
    repeat('b', 64), 'checkout-worker', 120
  ) <> 'claimed' then
    raise exception 'Could not create initial verified checkout event';
  end if;

  if not public.apply_verified_automation_payment(
    'paddle', 'evt-lifecycle-worker-checkout-001', 'checkout-worker',
    v_reference, 'txn-lifecycle-worker-001', 2900, 'USD',
    'ctm-lifecycle-worker-001', 'sub-lifecycle-worker-001'
  ) then
    raise exception 'Initial checkout did not establish provider subscription';
  end if;

  if public.claim_automation_payment_event(
    'paddle', 'evt-lifecycle-worker-update-001', 'subscription.updated', now(),
    repeat('c', 64), 'webhook-intake', 120
  ) <> 'claimed' then
    raise exception 'Could not create subscription lifecycle event';
  end if;

  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-lifecycle-worker-update-001', 'webhook-intake',
    jsonb_build_object(
      'eventType', 'subscription.updated',
      'subscription', jsonb_build_object('id', 'sub-lifecycle-worker-001')
    )
  ) then
    raise exception 'Could not persist normalized subscription facts';
  end if;

  select * into v_claim
    from public.claim_next_automation_subscription_event('subscription-worker', 120);

  if v_claim.provider_event_id <> 'evt-lifecycle-worker-update-001'
     or v_claim.provider_subscription_id <> 'sub-lifecycle-worker-001'
     or v_claim.provider_customer_id <> 'ctm-lifecycle-worker-001'
     or v_claim.plan_code <> 'pro'
     or v_claim.current_period_started_at is null
     or v_claim.current_period_ends_at is null then
    raise exception 'Subscription worker did not receive the verified checkout mapping';
  end if;

  if exists (
    select 1 from public.claim_next_automation_payment_event('payment-worker', 120)
  ) then
    raise exception 'Payment worker must not claim subscription lifecycle events';
  end if;

  v_applied := public.apply_automation_provider_subscription_event(
    'paddle', 'evt-lifecycle-worker-update-001', 'subscription-worker',
    'sub-lifecycle-worker-001', 'past_due', v_claim.plan_code,
    now() - interval '1 day', now() + interval '29 days',
    false, null, now() + interval '2 minutes', 'ctm-lifecycle-worker-001'
  );
  if not v_applied then
    raise exception 'Leased subscription lifecycle event did not apply';
  end if;

  if (select subscription_status from public.automation_billing_accounts where user_id = v_user)
     <> 'past_due' then
    raise exception 'Subscription state was not synchronized to billing entitlements';
  end if;

  if (select status from public.automation_payment_provider_events
       where provider = 'paddle' and provider_event_id = 'evt-lifecycle-worker-update-001')
     <> 'processed' then
    raise exception 'Lifecycle event was not atomically completed';
  end if;

  -- Recurring Paddle transaction events have a subscription id but no checkout
  -- merchant reference; the first-checkout worker must leave them for renewal accounting.
  if public.claim_automation_payment_event(
    'paddle', 'evt-lifecycle-worker-renewal-001', 'transaction.completed', now(),
    repeat('d', 64), 'webhook-intake', 120
  ) <> 'claimed' then
    raise exception 'Could not create recurring transaction event';
  end if;
  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-lifecycle-worker-renewal-001', 'webhook-intake',
    jsonb_build_object(
      'eventType', 'transaction.completed',
      'transaction', jsonb_build_object(
        'id', 'txn-lifecycle-worker-renewal-001',
        'subscriptionId', 'sub-lifecycle-worker-001',
        'merchantReference', null,
        'currency', 'USD'
      )
    )
  ) then
    raise exception 'Could not persist recurring transaction facts';
  end if;
  if exists (select 1 from public.claim_next_automation_payment_event('payment-worker', 120)) then
    raise exception 'Initial checkout worker must not claim Paddle recurring transactions';
  end if;
end
$$;

rollback;
