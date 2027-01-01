begin;

do $$
declare
  v_user uuid := 'a6b2c3d4-5e6f-4a7b-8c9d-1e2f3a4b5c6d';
  v_start timestamptz := now() - interval '10 days';
  v_end timestamptz := now() + interval '20 days';
  v_claim text;
  v_stored boolean;
  v_applied boolean;
  v_balance bigint;
  v_risk text;
begin
  insert into auth.users(id) values (v_user);
  insert into public.automation_billing_accounts(user_id, plan_code, subscription_status,
    available_credits, period_started_at, period_ends_at)
  values (v_user, 'pro', 'active', 100, v_start, v_end)
  on conflict (user_id) do update set available_credits = 100,
    plan_code = 'pro', subscription_status = 'active',
    period_started_at = v_start, period_ends_at = v_end, billing_risk_state = 'clear';

  insert into public.automation_provider_subscriptions(
    user_id, provider, provider_subscription_id, provider_customer_id,
    plan_code, status, current_period_started_at, current_period_ends_at,
    last_provider_event_at, last_provider_event_id,
    billing_amount_minor, billing_currency, included_credits
  ) values (
    v_user, 'paddle', 'sub-adjustment-smoke', 'ctm-adjustment-smoke',
    'pro', 'active', v_start, v_end, now() - interval '1 day',
    'seed-adjustment-smoke', 2900, 'USD', 5000
  );

  v_claim := public.claim_automation_payment_event(
    'paddle', 'evt_adjustment_smoke', 'adjustment.created',
    now(), repeat('c', 64), 'adjustment-webhook', 120
  );
  if v_claim <> 'claimed' then raise exception 'Adjustment event inbox claim failed: %', v_claim; end if;

  v_stored := public.store_automation_payment_event_facts(
    'paddle', 'evt_adjustment_smoke', 'adjustment-webhook',
    jsonb_build_object(
      'eventType', 'adjustment.created',
      'adjustment', jsonb_build_object(
        'id', 'adj-adjustment-smoke',
        'action', 'chargeback',
        'status', 'approved',
        'transactionId', 'txn-adjustment-smoke',
        'subscriptionId', 'sub-adjustment-smoke',
        'customerId', 'ctm-adjustment-smoke',
        'amountMinor', '2900',
        'currency', 'USD'
      )
    )
  );
  if not v_stored then raise exception 'Adjustment facts could not be stored'; end if;

  v_claim := null;
  select provider_event_id into v_claim
    from public.claim_next_automation_adjustment_event('adjustment-worker', 120);
  if v_claim <> 'evt_adjustment_smoke' then raise exception 'Adjustment event was not claimable'; end if;

  v_applied := public.apply_verified_automation_adjustment(
    'evt_adjustment_smoke', 'adjustment-worker', 'adj-adjustment-smoke',
    'txn-adjustment-smoke', 'sub-adjustment-smoke', 'ctm-adjustment-smoke',
    'chargeback', 'approved', 2900, 'USD', now()
  );
  if not v_applied then raise exception 'Verified chargeback was not applied'; end if;

  select billing_risk_state, available_credits into v_risk, v_balance
    from public.automation_billing_accounts where user_id = v_user;
  if v_risk <> 'chargeback_hold' then raise exception 'Chargeback did not activate account hold'; end if;
  if v_balance <> 100 then raise exception 'Chargeback incorrectly clawed back credits'; end if;
  if (select count(*) from public.automation_billing_adjustment_events
       where provider_event_id = 'evt_adjustment_smoke') <> 1 then
    raise exception 'Adjustment evidence was not recorded exactly once';
  end if;

  begin
    perform public.reserve_automation_credits(v_user, 'chargeback-hold-run', 1);
    raise exception 'New automation reservation was allowed during chargeback hold';
  exception when insufficient_privilege then
    null;
  end;
end
$$;

rollback;
