-- Immutable Paddle adjustment evidence and conservative billing-risk controls.
-- No automatic credit clawback: refund/chargeback facts are recorded, new runs are
-- blocked where risk is material, and a human review is required for restoration.

alter table public.automation_billing_accounts
  add column if not exists billing_risk_state text not null default 'clear'
  check (billing_risk_state in ('clear', 'review_required', 'chargeback_hold'));

create table if not exists public.automation_billing_adjustment_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider = 'paddle'),
  provider_adjustment_id text not null,
  provider_event_id text not null,
  provider_transaction_id text not null,
  provider_subscription_id text,
  provider_customer_id text not null,
  action text not null check (action in ('credit', 'refund', 'chargeback', 'chargeback_warning', 'chargeback_reverse')),
  adjustment_status text not null check (adjustment_status in ('pending_approval', 'approved', 'rejected', 'reversed')),
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (provider, provider_event_id),
  unique (provider, provider_adjustment_id, provider_event_id)
);

create index if not exists automation_billing_adjustment_user_idx
  on public.automation_billing_adjustment_events(user_id, occurred_at desc);

alter table public.automation_billing_adjustment_events enable row level security;
revoke all on public.automation_billing_adjustment_events from public, anon, authenticated;
grant all on public.automation_billing_adjustment_events to service_role;

create or replace function public.store_automation_payment_event_facts(
  p_provider text,
  p_provider_event_id text,
  p_worker_id text,
  p_normalized_data jsonb
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
  v_allowed_keys text[] := array['eventType', 'transaction', 'subscription', 'pesapalNotice', 'adjustment'];
begin
  if p_provider not in ('paddle', 'pesapal', 'flutterwave')
     or p_provider_event_id is null or p_worker_id is null
     or p_normalized_data is null or jsonb_typeof(p_normalized_data) <> 'object'
     or octet_length(p_normalized_data::text) > 16384
     or exists (select 1 from jsonb_object_keys(p_normalized_data) as keys(key)
                where keys.key <> all(v_allowed_keys)) then
    raise exception 'Invalid normalized payment event facts' using errcode = '22023';
  end if;

  select * into v_event from public.automation_payment_provider_events
   where provider = p_provider and provider_event_id = p_provider_event_id for update;
  if not found then return false; end if;
  if v_event.status <> 'processing' or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then return false; end if;

  -- Intake has durably stored the allowlisted facts. Release the short
  -- webhook lease so the dedicated domain worker can claim the event immediately.
  update public.automation_payment_provider_events
     set normalized_data = p_normalized_data,
         status = 'received',
         lease_owner = null,
         lease_expires_at = null
   where id = v_event.id;
  return true;
end;
$$;

revoke all on function public.store_automation_payment_event_facts(text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.store_automation_payment_event_facts(text, text, text, jsonb)
  to service_role;

create or replace function public.claim_next_automation_adjustment_event(
  p_worker_id text,
  p_lease_seconds integer default 120
) returns table (
  provider_event_id text,
  event_type text,
  normalized_data jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
begin
  if p_worker_id is null or length(p_worker_id) not between 1 and 120
     or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
    raise exception 'Invalid adjustment worker lease' using errcode = '22023';
  end if;

  select e.* into v_event
    from public.automation_payment_provider_events e
   where e.provider = 'paddle'
     and e.event_type in ('adjustment.created', 'adjustment.updated')
     and e.normalized_data #>> '{adjustment,id}' is not null
     and (e.status = 'received' or (e.status = 'processing' and e.lease_expires_at <= now()))
   order by e.received_at asc, e.id asc
   for update skip locked limit 1;

  if not found then return; end if;
  update public.automation_payment_provider_events e
     set status = 'processing', attempt_count = e.attempt_count + 1,
         lease_owner = p_worker_id,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         last_error_code = null
   where e.id = v_event.id returning e.* into v_event;

  return query select v_event.provider_event_id, v_event.event_type, v_event.normalized_data;
end;
$$;

create or replace function public.apply_verified_automation_adjustment(
  p_provider_event_id text,
  p_worker_id text,
  p_adjustment_id text,
  p_transaction_id text,
  p_subscription_id text,
  p_customer_id text,
  p_action text,
  p_status text,
  p_amount_minor bigint,
  p_currency text,
  p_occurred_at timestamptz
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
  v_subscription public.automation_provider_subscriptions%rowtype;
  v_intent public.automation_billing_checkout_intents%rowtype;
  v_user_id uuid;
  v_facts jsonb;
  v_risk text;
begin
  if p_provider_event_id is null or p_worker_id is null or p_adjustment_id is null
     or p_transaction_id is null or p_customer_id is null
     or p_action not in ('credit','refund','chargeback','chargeback_warning','chargeback_reverse')
     or p_status not in ('pending_approval','approved','rejected','reversed')
     or p_amount_minor is null or p_amount_minor < 0
     or p_currency is null or p_currency !~ '^[A-Z]{3}$'
     or p_occurred_at is null then
    raise exception 'Invalid verified adjustment facts' using errcode = '22023';
  end if;

  select * into v_event from public.automation_payment_provider_events
   where provider = 'paddle' and provider_event_id = p_provider_event_id for update;
  if not found then raise exception 'Adjustment event not found' using errcode = 'P0002'; end if;
  if v_event.status <> 'processing' or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then return false; end if;

  v_facts := v_event.normalized_data -> 'adjustment';
  if v_event.event_type not in ('adjustment.created', 'adjustment.updated')
     or v_facts ->> 'id' is distinct from p_adjustment_id
     or v_facts ->> 'transactionId' is distinct from p_transaction_id
     or v_facts ->> 'customerId' is distinct from p_customer_id
     or v_facts ->> 'action' is distinct from p_action
     or v_facts ->> 'status' is distinct from p_status
     or v_facts ->> 'amountMinor' is distinct from p_amount_minor::text
     or v_facts ->> 'currency' is distinct from p_currency
     or coalesce(v_facts ->> 'subscriptionId','') <> coalesce(p_subscription_id,'') then
    raise exception 'Authoritative adjustment does not match authenticated webhook facts' using errcode = '22023';
  end if;

  if p_subscription_id is not null then
    select * into v_subscription from public.automation_provider_subscriptions
     where provider = 'paddle' and provider_subscription_id = p_subscription_id for update;
    if not found or v_subscription.provider_customer_id is distinct from p_customer_id then
      raise exception 'Adjustment subscription mapping is not verified' using errcode = '22023';
    end if;
    v_user_id := v_subscription.user_id;
  else
    select * into v_intent from public.automation_billing_checkout_intents
     where provider = 'paddle' and provider_transaction_id = p_transaction_id
       and provider_customer_id = p_customer_id for update;
    if not found then
      update public.automation_payment_provider_events
         set status = 'ignored', processed_at = now(), lease_owner = null, lease_expires_at = null
       where id = v_event.id;
      return false;
    end if;
    v_user_id := v_intent.user_id;
  end if;

  if exists (select 1 from public.automation_billing_adjustment_events
              where provider = 'paddle' and provider_event_id = p_provider_event_id) then
    return true;
  end if;

  insert into public.automation_billing_adjustment_events(
    user_id, provider, provider_adjustment_id, provider_event_id,
    provider_transaction_id, provider_subscription_id, provider_customer_id,
    action, adjustment_status, amount_minor, currency, occurred_at
  ) values (
    v_user_id, 'paddle', p_adjustment_id, p_provider_event_id,
    p_transaction_id, p_subscription_id, p_customer_id,
    p_action, p_status, p_amount_minor, p_currency, p_occurred_at
  );

  v_risk := case
    when p_action = 'chargeback' then 'chargeback_hold'
    when p_action = 'chargeback_warning' then 'review_required'
    when p_action = 'refund' and p_status = 'approved' then 'review_required'
    when p_action = 'chargeback_reverse' then 'review_required'
    else null
  end;

  if v_risk is not null then
    update public.automation_billing_accounts
       set billing_risk_state = case
         when billing_risk_state = 'chargeback_hold' then billing_risk_state
         when v_risk = 'chargeback_hold' then v_risk
         else 'review_required'
       end,
       updated_at = now()
     where user_id = v_user_id;
  end if;

  update public.automation_payment_provider_events
     set status = 'processed', processed_at = now(), lease_owner = null, lease_expires_at = null
   where id = v_event.id;
  return true;
end;
$$;

revoke all on function public.claim_next_automation_adjustment_event(text, integer)
  from public, anon, authenticated;
revoke all on function public.apply_verified_automation_adjustment(text, text, text, text, text, text, text, text, bigint, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_next_automation_adjustment_event(text, integer) to service_role;
grant execute on function public.apply_verified_automation_adjustment(text, text, text, text, text, text, text, text, bigint, text, timestamptz)
  to service_role;

-- Risk holds prevent additional workflow spend. Existing reservations remain
-- untouched for safe completion/reconciliation; no credits are clawed back here.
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
  select * into v_account from public.automation_billing_accounts
   where user_id = p_user_id for update;
  if not found then raise exception 'Billing account not found' using errcode = 'P0002'; end if;
  select * into v_reservation from public.automation_credit_reservations
   where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if v_reservation.reserved_credits <> p_credits then
      raise exception 'Idempotency key was already used with a different credit amount' using errcode = '22023';
    end if;
    return v_reservation.id;
  end if;
  if v_account.billing_risk_state <> 'clear' then
    raise exception 'Billing account requires financial review before new automation runs' using errcode = '42501';
  end if;
  if v_account.subscription_status not in ('trialing','active') or v_account.period_ends_at <= now() then
    raise exception 'Subscription is not entitled to run automations' using errcode = '42501';
  end if;
  if v_account.available_credits < p_credits then
    raise exception 'Insufficient automation credits' using errcode = 'P0001';
  end if;
  update public.automation_billing_accounts
     set available_credits = available_credits - p_credits,
         reserved_credits = reserved_credits + p_credits, updated_at = now()
   where user_id = p_user_id;
  insert into public.automation_credit_reservations(user_id,idempotency_key,reserved_credits)
  values (p_user_id,p_idempotency_key,p_credits) returning * into v_reservation;
  insert into public.automation_credit_ledger(
    user_id,reservation_id,event_type,credits_delta,available_after,reserved_after,idempotency_key
  ) values (
    p_user_id,v_reservation.id,'reserve',-p_credits,
    v_account.available_credits-p_credits,v_account.reserved_credits+p_credits,p_idempotency_key
  );
  return v_reservation.id;
end;
$$;

revoke all on function public.reserve_automation_credits(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.reserve_automation_credits(uuid, text, bigint) to service_role;
comment on table public.automation_billing_adjustment_events is
  'Immutable, provider-verified Paddle refund, credit and chargeback adjustment evidence; risk restoration requires explicit admin review.';
