-- Verify signup provisioning and explicit stale-reservation reconciliation.
do $$
declare
  v_user uuid := '00000000-0000-4000-8000-000000000042';
  v_reservation uuid;
  v_count integer;
  v_account public.automation_billing_accounts%rowtype;
begin
  insert into auth.users(id) values (v_user);
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if not found or v_account.plan_code <> 'free' or v_account.available_credits <> 100 then
    raise exception 'signup did not provision the baseline free account';
  end if;

  update public.automation_billing_accounts
     set subscription_status = 'active', available_credits = 100
   where user_id = v_user;

  v_reservation := public.reserve_automation_credits(v_user, 'ci-stale-reserve-01', 8);
  update public.automation_credit_reservations
     set created_at = now() - interval '2 hours'
   where id = v_reservation;

  v_count := public.flag_stale_automation_credit_reservations(interval '1 hour');
  if v_count <> 1 then raise exception 'stale reservation was not flagged'; end if;
  if (select status from public.automation_credit_reservations where id = v_reservation) <> 'reserved' then
    raise exception 'stale detection must not automatically release credits';
  end if;

  perform public.resolve_automation_credit_reconciliation(
    v_user, v_reservation, 3, false, 'ci-reconcile-0001'
  );
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.available_credits <> 97 or v_account.reserved_credits <> 0 then
    raise exception 'reconciliation did not settle measured credit usage';
  end if;
  if (select status from public.automation_credit_reconciliation where reservation_id = v_reservation) <> 'resolved' then
    raise exception 'reconciliation record was not marked resolved';
  end if;

  v_reservation := public.reserve_automation_credits(v_user, 'ci-stale-reserve-02', 5);
  update public.automation_credit_reservations
     set created_at = now() - interval '2 hours'
   where id = v_reservation;
  perform public.flag_stale_automation_credit_reservations(interval '1 hour');
  perform public.resolve_automation_credit_reconciliation(
    v_user, v_reservation, 0, true, 'ci-reconcile-0002'
  );
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.available_credits <> 97 or v_account.reserved_credits <> 0 then
    raise exception 'confirmed no-side-effect resolution did not release credits';
  end if;
end;
$$;
