\set ON_ERROR_STOP on
begin;

do $$
declare
  v_worker text := 'webhook-intake-smoke';
  v_claim text;
  v_stored boolean;
  v_facts jsonb;
begin
  v_claim := public.claim_automation_payment_event(
    'paddle', 'evt_intake_smoke', 'transaction.completed',
    now(), repeat('a', 64), v_worker, 60
  );
  if v_claim <> 'claimed' then
    raise exception 'Expected first verified event to be claimed, got %', v_claim;
  end if;

  v_stored := public.store_automation_payment_event_facts(
    'paddle', 'evt_intake_smoke', v_worker,
    jsonb_build_object(
      'eventType', 'transaction.completed',
      'transaction', jsonb_build_object(
        'id', 'txn_smoke', 'merchantReference', 'AS-0123456789ABCDEF0123456789ABCDEF',
        'amountMinor', '2900', 'currency', 'USD'
      )
    )
  );
  if not v_stored then raise exception 'Expected leased worker to store normalized facts'; end if;

  select normalized_data into v_facts
    from public.automation_payment_provider_events
   where provider = 'paddle' and provider_event_id = 'evt_intake_smoke';
  if v_facts #>> '{transaction,merchantReference}' <> 'AS-0123456789ABCDEF0123456789ABCDEF'
     or v_facts #>> '{transaction,amountMinor}' <> '2900' then
    raise exception 'Normalized payment facts were not persisted as expected';
  end if;

  begin
    perform public.store_automation_payment_event_facts(
      'paddle', 'evt_intake_smoke', v_worker,
      jsonb_build_object('rawBody', 'must-not-be-accepted')
    );
    raise exception 'Unexpected arbitrary payload key accepted';
  exception when invalid_parameter_value then
    null;
  end;
end;
$$;

rollback;
