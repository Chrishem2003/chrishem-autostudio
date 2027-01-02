-- Exercise atomic reserve, idempotent retry, partial settlement and release.
do $$
declare
  v_user uuid := '00000000-0000-4000-8000-000000000041';
  v_reservation uuid;
  v_retry uuid;
  v_release uuid;
  v_account public.automation_billing_accounts%rowtype;
  v_ledger_id uuid;
  mutation_rejected boolean := false;
begin
  insert into auth.users(id) values (v_user);
  -- This smoke test runs before the later signup-provisioning migration.
  -- Provision the test account explicitly here; the next migration separately
  -- verifies that the auth.users trigger provisions accounts automatically.
  insert into public.automation_billing_accounts(
    user_id, plan_code, subscription_status, available_credits
  ) values (v_user, 'pro', 'active', 100);

  v_reservation := public.reserve_automation_credits(v_user, 'ci-reserve-0001', 10);
  v_retry := public.reserve_automation_credits(v_user, 'ci-reserve-0001', 10);
  if v_reservation <> v_retry then
    raise exception 'idempotent reservation returned a different ID';
  end if;

  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.available_credits <> 90 or v_account.reserved_credits <> 10 then
    raise exception 'reservation did not atomically move available credits';
  end if;

  perform public.settle_automation_credits(v_user, v_reservation, 6, null);
  -- Exact replay is idempotent, but the same reservation/amount cannot be
  -- attributed to a different workflow run.
  perform public.settle_automation_credits(v_user, v_reservation, 6, null);
  begin
    perform public.settle_automation_credits(
      v_user, v_reservation, 6, '00000000-0000-4000-8000-000000000099'
    );
    raise exception 'settlement replay with a different run ID was accepted';
  exception when sqlstate '22023' then
    null;
  end;
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.available_credits <> 94 or v_account.reserved_credits <> 0 then
    raise exception 'partial settlement did not refund unused credits';
  end if;

  v_release := public.reserve_automation_credits(v_user, 'ci-reserve-0002', 7);
  perform public.release_automation_credits(v_user, v_release);
  select * into v_account from public.automation_billing_accounts where user_id = v_user;
  if v_account.available_credits <> 94 or v_account.reserved_credits <> 0 then
    raise exception 'release did not restore reserved credits';
  end if;

  select id into v_ledger_id from public.automation_credit_ledger
   where user_id = v_user and event_type = 'reserve' limit 1;
  begin
    update public.automation_credit_ledger set credits_delta = 0 where id = v_ledger_id;
  exception when sqlstate '55000' then
    mutation_rejected := true;
  end;
  if not mutation_rejected then
    raise exception 'credit ledger UPDATE was not rejected';
  end if;

  if (select count(*) from public.automation_credit_ledger where user_id = v_user) <> 4 then
    raise exception 'unexpected number of append-only credit ledger events';
  end if;
end;
$$;
