-- Bind an idempotent credit settlement replay to the same workflow run.
-- A reservation replay with the same amount but a different run must not report
-- success: that would make the financial ledger appear to belong to the wrong run.
create or replace function public.settle_automation_credits(
  p_user_id uuid,
  p_reservation_id uuid,
  p_actual_credits bigint,
  p_workflow_run_id uuid default null
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account public.automation_billing_accounts%rowtype;
  v_reservation public.automation_credit_reservations%rowtype;
  v_refund bigint;
begin
  if p_user_id is null or p_reservation_id is null or p_actual_credits is null or p_actual_credits < 0 then
    raise exception 'Invalid credit settlement request' using errcode = '22023';
  end if;

  select * into v_account from public.automation_billing_accounts
   where user_id = p_user_id for update;
  if not found then raise exception 'Billing account not found' using errcode = 'P0002'; end if;

  select * into v_reservation from public.automation_credit_reservations
   where id = p_reservation_id and user_id = p_user_id for update;
  if not found then raise exception 'Credit reservation not found' using errcode = 'P0002'; end if;
  if v_reservation.status = 'settled' then
    if v_reservation.settled_credits <> p_actual_credits then
      raise exception 'Reservation already settled with a different amount' using errcode = '22023';
    end if;
    if v_reservation.workflow_run_id is distinct from p_workflow_run_id then
      raise exception 'Reservation already settled against a different workflow run' using errcode = '22023';
    end if;
    return true;
  end if;
  if v_reservation.status <> 'reserved' or p_actual_credits > v_reservation.reserved_credits then
    raise exception 'Invalid reservation state or settlement exceeds reservation' using errcode = '22023';
  end if;

  v_refund := v_reservation.reserved_credits - p_actual_credits;
  update public.automation_billing_accounts
     set available_credits = available_credits + v_refund,
         reserved_credits = reserved_credits - v_reservation.reserved_credits,
         updated_at = now()
   where user_id = p_user_id;

  update public.automation_credit_reservations
     set status = 'settled', settled_credits = p_actual_credits,
         workflow_run_id = p_workflow_run_id, settled_at = now()
   where id = p_reservation_id;

  insert into public.automation_credit_ledger(
    user_id, reservation_id, event_type, credits_delta,
    available_after, reserved_after, idempotency_key,
    metadata
  ) values (
    p_user_id, p_reservation_id, 'settle', -p_actual_credits,
    v_account.available_credits + v_refund,
    v_account.reserved_credits - v_reservation.reserved_credits,
    'settle:' || p_reservation_id::text,
    jsonb_build_object('reserved_credits', v_reservation.reserved_credits, 'actual_credits', p_actual_credits)
  );
  return true;
end;
$$;


comment on function public.settle_automation_credits(uuid, uuid, bigint, uuid) is
  'Settles a credit reservation once; identical retries must match both amount and workflow run identity.';
