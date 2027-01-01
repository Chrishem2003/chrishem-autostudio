begin;

do $$
declare
  v_user uuid := 'd7a1b2d3-4e5f-4a6b-8c9d-0e1f2a3b4c5d';
  v_reference text;
  v_initial_period_end timestamptz;
  v_next_period_start timestamptz;
  v_next_period_end timestamptz;
  v_third_period_start timestamptz;
  v_third_period_end timestamptz;
  v_claim record;
  v_credits_before bigint;
  v_credits_after bigint;
  v_applied boolean;
begin
  insert into auth.users(id) values (v_user);
  v_reference := public.create_automation_billing_checkout_intent(
    v_user, 'paddle', 'renewal-worker-checkout-001', 'pro', 2900, 'USD', 5000,
    now() + interval '30 minutes'
  );

  if public.claim_automation_payment_event(
    'paddle', 'evt-renewal-worker-checkout-001', 'transaction.completed', now(),
    repeat('a', 64), 'checkout-worker', 120
  ) <> 'claimed' then
    raise exception 'Could not claim initial checkout event';
  end if;

  if not public.apply_verified_automation_payment(
    'paddle', 'evt-renewal-worker-checkout-001', 'checkout-worker',
    v_reference, 'txn-renewal-worker-initial-001', 2900, 'USD',
    'ctm-renewal-worker-001', 'sub-renewal-worker-001'
  ) then
    raise exception 'Initial checkout activation failed';
  end if;

  select period_ends_at, available_credits
    into v_initial_period_end, v_credits_before
    from public.automation_billing_accounts where user_id = v_user;

  v_next_period_start := v_initial_period_end;
  v_next_period_end := v_initial_period_end + interval '1 month';

  if public.claim_automation_payment_event(
    'paddle', 'evt-renewal-worker-subscription-001', 'subscription.updated',
    now() + interval '2 minutes', repeat('b', 64), 'webhook-intake', 120
  ) <> 'claimed' then
    raise exception 'Could not claim subscription update event';
  end if;

  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-renewal-worker-subscription-001', 'webhook-intake',
    jsonb_build_object(
      'eventType', 'subscription.updated',
      'subscription', jsonb_build_object('id', 'sub-renewal-worker-001')
    )
  ) then
    raise exception 'Could not store subscription update facts';
  end if;

  select * into v_claim
    from public.claim_next_automation_subscription_event('subscription-worker', 120);
  if v_claim.provider_event_id <> 'evt-renewal-worker-subscription-001' then
    raise exception 'Subscription update event was not claimed';
  end if;

  if not public.apply_automation_provider_subscription_event(
    'paddle', 'evt-renewal-worker-subscription-001', 'subscription-worker',
    'sub-renewal-worker-001', 'active', 'pro',
    v_next_period_start, v_next_period_end,
    false, null, now() + interval '2 minutes', 'ctm-renewal-worker-001'
  ) then
    raise exception 'Subscription state synchronization failed';
  end if;

  -- The provider can announce a new billing period before it is paid.
  if (select period_ends_at from public.automation_billing_accounts where user_id = v_user)
     <> v_initial_period_end then
    raise exception 'Unpaid subscription notification extended paid access';
  end if;

  if public.claim_automation_payment_event(
    'paddle', 'evt-renewal-worker-payment-001', 'transaction.completed',
    now() + interval '3 minutes', repeat('c', 64), 'webhook-intake', 120
  ) <> 'claimed' then
    raise exception 'Could not claim recurring payment event';
  end if;

  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-renewal-worker-payment-001', 'webhook-intake',
    jsonb_build_object(
      'eventType', 'transaction.completed',
      'transaction', jsonb_build_object(
        'id', 'txn-renewal-worker-recurring-001',
        'merchantReference', null,
        'amountMinor', '2900',
        'currency', 'USD',
        'customerId', 'ctm-renewal-worker-001',
        'subscriptionId', 'sub-renewal-worker-001'
      )
    )
  ) then
    raise exception 'Could not store recurring payment facts';
  end if;

  select * into v_claim
    from public.claim_next_automation_renewal_event('renewal-worker', 120);
  if v_claim.provider_event_id <> 'evt-renewal-worker-payment-001'
     or v_claim.provider_transaction_id <> 'txn-renewal-worker-recurring-001'
     or v_claim.provider_subscription_id <> 'sub-renewal-worker-001'
     or v_claim.provider_customer_id <> 'ctm-renewal-worker-001'
     or v_claim.plan_code <> 'pro'
     or v_claim.billing_amount_minor <> 2900
     or v_claim.billing_currency <> 'USD'
     or v_claim.included_credits <> 5000
     or v_claim.subscription_period_started_at <> v_next_period_start
     or v_claim.subscription_period_ends_at <> v_next_period_end then
    raise exception 'Renewal worker did not receive the verified subscription contract';
  end if;

  if not public.apply_verified_automation_renewal(
    'evt-renewal-worker-payment-001', 'renewal-worker',
    'txn-renewal-worker-recurring-001', 'sub-renewal-worker-001',
    'ctm-renewal-worker-001', 2900, 'USD',
    v_next_period_start, v_next_period_end
  ) then
    raise exception 'Verified renewal did not apply';
  end if;

  select available_credits into v_credits_after
    from public.automation_billing_accounts where user_id = v_user;

  if v_credits_after <> v_credits_before + 5000 then
    raise exception 'Renewal credit grant was not exactly one period allowance';
  end if;
  if (select period_ends_at from public.automation_billing_accounts where user_id = v_user)
     <> v_next_period_end then
    raise exception 'Verified renewal did not extend the paid period';
  end if;
  if (select count(*) from public.automation_provider_renewal_invoices
       where provider = 'paddle' and provider_transaction_id = 'txn-renewal-worker-recurring-001') <> 1 then
    raise exception 'Renewal invoice receipt was not recorded exactly once';
  end if;
  if (select count(*) from public.automation_credit_ledger
       where user_id = v_user and idempotency_key = 'renewal:paddle:txn-renewal-worker-recurring-001'
         and event_type = 'grant') <> 1 then
    raise exception 'Renewal credit ledger entry was not recorded exactly once';
  end if;

  -- A retry after the commit is idempotent even though the inbox event is terminal.
  if not public.apply_verified_automation_renewal(
    'evt-renewal-worker-payment-001', 'renewal-worker',
    'txn-renewal-worker-recurring-001', 'sub-renewal-worker-001',
    'ctm-renewal-worker-001', 2900, 'USD',
    v_next_period_start, v_next_period_end
  ) then
    raise exception 'Idempotent renewal retry did not return success';
  end if;
  if (select available_credits from public.automation_billing_accounts where user_id = v_user)
     <> v_credits_after then
    raise exception 'Idempotent renewal retry granted credits twice';
  end if;

  -- Simulate transaction.completed arriving before the matching subscription.updated.
  v_third_period_start := v_next_period_end;
  v_third_period_end := v_third_period_start + interval '1 month';
  if public.claim_automation_payment_event(
    'paddle', 'evt-renewal-worker-payment-002', 'transaction.completed',
    now() + interval '4 minutes', repeat('e', 64), 'webhook-intake', 120
  ) <> 'claimed' then
    raise exception 'Could not claim out-of-order renewal event';
  end if;
  if not public.store_automation_payment_event_facts(
    'paddle', 'evt-renewal-worker-payment-002', 'webhook-intake',
    jsonb_build_object(
      'eventType', 'transaction.completed',
      'transaction', jsonb_build_object(
        'id', 'txn-renewal-worker-recurring-002',
        'merchantReference', null,
        'amountMinor', '2900',
        'currency', 'USD',
        'customerId', 'ctm-renewal-worker-001',
        'subscriptionId', 'sub-renewal-worker-001'
      )
    )
  ) then
    raise exception 'Could not store out-of-order renewal facts';
  end if;
  select * into v_claim
    from public.claim_next_automation_renewal_event('renewal-worker-2', 120);
  if v_claim.provider_event_id <> 'evt-renewal-worker-payment-002' then
    raise exception 'Out-of-order renewal event was not claimable';
  end if;
  if not public.apply_verified_automation_renewal(
    'evt-renewal-worker-payment-002', 'renewal-worker-2',
    'txn-renewal-worker-recurring-002', 'sub-renewal-worker-001',
    'ctm-renewal-worker-001', 2900, 'USD',
    v_third_period_start, v_third_period_end
  ) then
    raise exception 'Renewal arriving before subscription update did not apply';
  end if;
  if (select period_ends_at from public.automation_billing_accounts where user_id = v_user)
     <> v_third_period_end then
    raise exception 'Out-of-order verified renewal did not advance the paid period';
  end if;
end
$$;

rollback;
