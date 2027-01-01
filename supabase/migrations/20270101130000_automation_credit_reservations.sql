-- Transactional credit reservations. No payment provider is called here.
-- Credits can only be added by a separately verified billing/admin workflow.
create table if not exists public.automation_billing_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan_code text not null default 'free'
    check (plan_code in ('free', 'creator', 'pro', 'business', 'enterprise')),
  subscription_status text not null default 'active'
    check (subscription_status in ('trialing', 'active', 'past_due', 'canceled', 'paused')),
  available_credits bigint not null default 100 check (available_credits >= 0),
  reserved_credits bigint not null default 0 check (reserved_credits >= 0),
  period_started_at timestamptz not null default date_trunc('month', now()),
  period_ends_at timestamptz not null default (date_trunc('month', now()) + interval '1 month'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint automation_billing_period_valid check (period_ends_at > period_started_at)
);

create table if not exists public.automation_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null check (length(idempotency_key) between 8 and 160),
  reserved_credits bigint not null check (reserved_credits > 0),
  settled_credits bigint check (settled_credits is null or settled_credits >= 0),
  status text not null default 'reserved' check (status in ('reserved', 'settled', 'released')),
  workflow_run_id uuid references public.run_logs(id) on delete set null,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  unique (user_id, idempotency_key),
  constraint automation_credit_settlement_valid
    check (settled_credits is null or settled_credits <= reserved_credits)
);

create table if not exists public.automation_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  reservation_id uuid references public.automation_credit_reservations(id) on delete set null,
  event_type text not null check (event_type in ('reserve', 'settle', 'release', 'grant', 'adjustment')),
  credits_delta bigint not null,
  available_after bigint not null check (available_after >= 0),
  reserved_after bigint not null check (reserved_after >= 0),
  idempotency_key text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key, event_type)
);

create index if not exists automation_credit_ledger_user_created_idx
  on public.automation_credit_ledger (user_id, created_at desc);
create index if not exists automation_credit_reservations_user_status_idx
  on public.automation_credit_reservations (user_id, status, created_at desc);

alter table public.automation_billing_accounts enable row level security;
alter table public.automation_credit_reservations enable row level security;
alter table public.automation_credit_ledger enable row level security;

revoke all on public.automation_billing_accounts from public, anon, authenticated;
revoke all on public.automation_credit_reservations from public, anon, authenticated;
revoke all on public.automation_credit_ledger from public, anon, authenticated;
grant select on public.automation_billing_accounts to authenticated;
grant select on public.automation_credit_reservations to authenticated;
grant select on public.automation_credit_ledger to authenticated;
grant all on public.automation_billing_accounts to service_role;
grant all on public.automation_credit_reservations to service_role;
grant all on public.automation_credit_ledger to service_role;

drop policy if exists automation_billing_account_select_own on public.automation_billing_accounts;
create policy automation_billing_account_select_own on public.automation_billing_accounts
  for select to authenticated using (user_id = auth.uid());
drop policy if exists automation_credit_reservation_select_own on public.automation_credit_reservations;
create policy automation_credit_reservation_select_own on public.automation_credit_reservations
  for select to authenticated using (user_id = auth.uid());
drop policy if exists automation_credit_ledger_select_own on public.automation_credit_ledger;
create policy automation_credit_ledger_select_own on public.automation_credit_ledger
  for select to authenticated using (user_id = auth.uid());

create or replace function public.reserve_automation_credits(
  p_user_id uuid,
  p_idempotency_key text,
  p_credits bigint
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account public.automation_billing_accounts%rowtype;
  v_reservation public.automation_credit_reservations%rowtype;
begin
  if p_user_id is null or p_idempotency_key is null
     or length(p_idempotency_key) not between 8 and 160
     or p_credits is null or p_credits <= 0 then
    raise exception 'Invalid credit reservation request' using errcode = '22023';
  end if;

  select * into v_account
    from public.automation_billing_accounts
   where user_id = p_user_id
   for update;
  if not found then
    raise exception 'Billing account not found' using errcode = 'P0002';
  end if;
  if v_account.subscription_status not in ('trialing', 'active')
     or v_account.period_ends_at <= now() then
    raise exception 'Subscription is not entitled to run automations' using errcode = '42501';
  end if;

  select * into v_reservation
    from public.automation_credit_reservations
   where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_reservation.reserved_credits <> p_credits then
      raise exception 'Idempotency key was already used with a different credit amount' using errcode = '22023';
    end if;
    return v_reservation.id;
  end if;

  if v_account.available_credits < p_credits then
    raise exception 'Insufficient automation credits' using errcode = 'P0001';
  end if;

  update public.automation_billing_accounts
     set available_credits = available_credits - p_credits,
         reserved_credits = reserved_credits + p_credits,
         updated_at = now()
   where user_id = p_user_id;

  insert into public.automation_credit_reservations(user_id, idempotency_key, reserved_credits)
  values (p_user_id, p_idempotency_key, p_credits)
  returning * into v_reservation;

  insert into public.automation_credit_ledger(
    user_id, reservation_id, event_type, credits_delta,
    available_after, reserved_after, idempotency_key
  ) values (
    p_user_id, v_reservation.id, 'reserve', -p_credits,
    v_account.available_credits - p_credits, v_account.reserved_credits + p_credits,
    p_idempotency_key
  );
  return v_reservation.id;
end;
$$;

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

create or replace function public.release_automation_credits(
  p_user_id uuid,
  p_reservation_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account public.automation_billing_accounts%rowtype;
  v_reservation public.automation_credit_reservations%rowtype;
begin
  select * into v_account from public.automation_billing_accounts
   where user_id = p_user_id for update;
  if not found then raise exception 'Billing account not found' using errcode = 'P0002'; end if;
  select * into v_reservation from public.automation_credit_reservations
   where id = p_reservation_id and user_id = p_user_id for update;
  if not found then raise exception 'Credit reservation not found' using errcode = 'P0002'; end if;
  if v_reservation.status = 'released' then return true; end if;
  if v_reservation.status <> 'reserved' then
    raise exception 'Only reserved credits can be released' using errcode = '22023';
  end if;

  update public.automation_billing_accounts
     set available_credits = available_credits + v_reservation.reserved_credits,
         reserved_credits = reserved_credits - v_reservation.reserved_credits,
         updated_at = now()
   where user_id = p_user_id;
  update public.automation_credit_reservations
     set status = 'released', settled_credits = 0, settled_at = now()
   where id = p_reservation_id;

  insert into public.automation_credit_ledger(
    user_id, reservation_id, event_type, credits_delta,
    available_after, reserved_after, idempotency_key
  ) values (
    p_user_id, p_reservation_id, 'release', v_reservation.reserved_credits,
    v_account.available_credits + v_reservation.reserved_credits,
    v_account.reserved_credits - v_reservation.reserved_credits,
    'release:' || p_reservation_id::text
  );
  return true;
end;
$$;

create or replace function public.reject_automation_credit_ledger_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  raise exception 'Automation credit ledger is append-only' using errcode = '55000';
end;
$$;

drop trigger if exists automation_credit_ledger_append_only on public.automation_credit_ledger;
create trigger automation_credit_ledger_append_only
  before update or delete on public.automation_credit_ledger
  for each row execute function public.reject_automation_credit_ledger_mutation();

revoke all on function public.reserve_automation_credits(uuid, text, bigint) from public, anon, authenticated;
revoke all on function public.settle_automation_credits(uuid, uuid, bigint, uuid) from public, anon, authenticated;
revoke all on function public.release_automation_credits(uuid, uuid) from public, anon, authenticated;
revoke all on function public.reject_automation_credit_ledger_mutation() from public, anon, authenticated;
grant execute on function public.reserve_automation_credits(uuid, text, bigint) to service_role;
grant execute on function public.settle_automation_credits(uuid, uuid, bigint, uuid) to service_role;
grant execute on function public.release_automation_credits(uuid, uuid) to service_role;
grant execute on function public.reject_automation_credit_ledger_mutation() to service_role;

comment on table public.automation_credit_ledger is
  'Append-only credit accounting. Reservation and settlement RPCs are service-role only; no payment provider is invoked by this migration.';
