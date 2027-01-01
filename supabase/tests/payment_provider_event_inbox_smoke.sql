\set ON_ERROR_STOP on
begin;

do $$
declare
  v_result text;
  v_completed boolean;
  v_attempts integer;
  v_status text;
begin
  v_result := public.claim_automation_payment_event(
    'paddle', 'evt-autostudio-001', 'subscription.updated', now(),
    repeat('a', 64), 'worker-a', 60
  );
  if v_result <> 'claimed' then raise exception 'Expected first event claim'; end if;

  v_result := public.claim_automation_payment_event(
    'paddle', 'evt-autostudio-001', 'subscription.updated', now(),
    repeat('a', 64), 'worker-b', 60
  );
  if v_result <> 'in_progress' then raise exception 'Concurrent delivery must not claim active lease'; end if;

  v_completed := public.complete_automation_payment_event(
    'paddle', 'evt-autostudio-001', 'worker-b', 'processed'
  );
  if v_completed then raise exception 'Non-owner must not complete event'; end if;

  v_completed := public.complete_automation_payment_event(
    'paddle', 'evt-autostudio-001', 'worker-a', 'processed'
  );
  if not v_completed then raise exception 'Lease owner should complete event'; end if;

  v_result := public.claim_automation_payment_event(
    'paddle', 'evt-autostudio-001', 'subscription.updated', now(),
    repeat('a', 64), 'worker-c', 60
  );
  if v_result <> 'duplicate' then raise exception 'Completed event must be idempotent'; end if;

  begin
    perform public.claim_automation_payment_event(
      'paddle', 'evt-autostudio-001', 'subscription.updated', now(),
      repeat('b', 64), 'worker-c', 60
    );
    raise exception 'Changed payload for same event ID must be rejected';
  exception when sqlstate '22023' then null;
  end;

  v_result := public.claim_automation_payment_event(
    'pesapal', 'evt-autostudio-002', 'payment.completed', now(),
    repeat('c', 64), 'worker-a', 60
  );
  if v_result <> 'claimed' then raise exception 'Expected second provider claim'; end if;

  if not public.fail_automation_payment_event(
    'pesapal', 'evt-autostudio-002', 'worker-a', 'temporary_failure'
  ) then raise exception 'Active worker should be able to release a failed event'; end if;

  v_result := public.claim_automation_payment_event(
    'pesapal', 'evt-autostudio-002', 'payment.completed', now(),
    repeat('c', 64), 'worker-b', 60
  );
  if v_result <> 'claimed' then raise exception 'Failed event should be retryable'; end if;

  select attempt_count, status into v_attempts, v_status
    from public.automation_payment_provider_events
   where provider = 'pesapal' and provider_event_id = 'evt-autostudio-002';
  if v_attempts <> 2 or v_status <> 'processing' then
    raise exception 'Retry attempt count/status mismatch';
  end if;

  if has_table_privilege('authenticated', 'public.automation_payment_provider_events', 'select') then
    raise exception 'Authenticated users must not read provider event inbox';
  end if;
  if has_function_privilege('authenticated',
    'public.claim_automation_payment_event(text,text,text,timestamp with time zone,text,text,integer)', 'execute') then
    raise exception 'Authenticated users must not claim provider events';
  end if;
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'automation_payment_provider_events'
       and column_name in ('raw_payload', 'payment_method', 'card_number')
  ) then
    raise exception 'Payment inbox must not persist raw payload or payment credentials';
  end if;
end
$$;

rollback;
