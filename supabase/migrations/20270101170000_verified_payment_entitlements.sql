-- Verified payment activation and idempotent credit grants.
-- Checkout intents are created only by trusted server code. Provider callbacks
-- must be authenticated and reconciled against authoritative payment status
-- before the apply RPC is called. No raw webhook or card data is stored.

create table if not exists public.automation_billing_checkout_intents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('paddle', 'pesapal', 'flutterwave')),
  idempotency_key text not null check (length(idempotency_key) between 8 and 160),
  merchant_reference text not null unique check (merchant_reference ~ '^AS-[A-F0-9]{32}$'),
  plan_code text not null check (plan_code in ('creator', 'pro', 'business', 'enterprise')),
  expected_amount_minor bigint not null check (expected_amount_minor > 0),
  expected_currency text not null check (expected_currency ~ '^[A-Z]{3}$'),
  included_credits bigint not null check (included_credits > 0),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'failed', 'expired')),
  provider_transaction_id text,
  provider_customer_id text,
  provider_subscription_id text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  unique (user_id, provider, idempotency_key),
  constraint automation_billing_checkout_paid_valid check (
    (status = 'paid' and provider_transaction_id is not null and paid_at is not null)
    or (status <> 'paid' and paid_at is null)
  )
);

create unique index if not exists automation_billing_checkout_provider_transaction_uidx
  on public.automation_billing_checkout_intents(provider, provider_transaction_id)
  where provider_transaction_id is not null;

create table if not exists public.automation_billing_payment_grants (
  id uuid primary key default gen_random_uuid(),
  checkout_intent_id uuid not null references public.automation_billing_checkout_intents(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('paddle', 'pesapal', 'flutterwave')),
  provider_event_id text not null check (length(provider_event_id) between 1 and 200),
  provider_transaction_id text not null check (length(provider_transaction_id) between 1 and 200),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  credits_granted bigint not null check (credits_granted > 0),
  created_at timestamptz not null default now(),
  unique (provider, provider_transaction_id),
  unique (provider, provider_event_id)
);

alter table public.automation_billing_checkout_intents enable row level security;
alter table public.automation_billing_payment_grants enable row level security;
revoke all on public.automation_billing_checkout_intents from public, anon, authenticated;
revoke all on public.automation_billing_payment_grants from public, anon, authenticated;
grant all on public.automation_billing_checkout_intents to service_role;
grant all on public.automation_billing_payment_grants to service_role;

create or replace function public.create_automation_billing_checkout_intent(
  p_user_id uuid,
  p_provider text,
  p_idempotency_key text,
  p_plan_code text,
  p_amount_minor bigint,
  p_currency text,
  p_included_credits bigint,
  p_expires_at timestamptz
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_intent public.automation_billing_checkout_intents%rowtype;
  v_reference text := 'AS-' || upper(replace(gen_random_uuid()::text, '-', ''));
begin
  if p_user_id is null
     or p_provider not in ('paddle', 'pesapal', 'flutterwave')
     or p_idempotency_key is null or length(p_idempotency_key) not between 8 and 160
     or p_plan_code not in ('creator', 'pro', 'business', 'enterprise')
     or p_amount_minor is null or p_amount_minor <= 0
     or p_currency is null or p_currency !~ '^[A-Z]{3}$'
     or p_included_credits is null or p_included_credits <= 0
     or p_expires_at is null
     or p_expires_at < now() + interval '5 minutes'
     or p_expires_at > now() + interval '24 hours' then
    raise exception 'Invalid billing checkout intent' using errcode = '22023';
  end if;

  if not exists (select 1 from public.automation_billing_accounts where user_id = p_user_id) then
    raise exception 'Billing account not found' using errcode = 'P0002';
  end if;

  insert into public.automation_billing_checkout_intents(
    user_id, provider, idempotency_key, merchant_reference, plan_code,
    expected_amount_minor, expected_currency, included_credits, expires_at
  ) values (
    p_user_id, p_provider, p_idempotency_key, v_reference, p_plan_code,
    p_amount_minor, p_currency, p_included_credits, p_expires_at
  ) on conflict (user_id, provider, idempotency_key) do nothing;

  select * into v_intent
    from public.automation_billing_checkout_intents
   where user_id = p_user_id and provider = p_provider
     and idempotency_key = p_idempotency_key
   for update;

  if v_intent.plan_code <> p_plan_code
     or v_intent.expected_amount_minor <> p_amount_minor
     or v_intent.expected_currency <> p_currency
     or v_intent.included_credits <> p_included_credits then
    raise exception 'Checkout idempotency key was reused with different terms' using errcode = '22023';
  end if;
  if v_intent.status <> 'pending' then
    raise exception 'Checkout intent is no longer pending' using errcode = '22023';
  end if;
  return v_intent.merchant_reference;
end;
$$;

create or replace function public.apply_verified_automation_payment(
  p_provider text,
  p_provider_event_id text,
  p_worker_id text,
  p_merchant_reference text,
  p_provider_transaction_id text,
  p_amount_minor bigint,
  p_currency text,
  p_provider_customer_id text default null,
  p_provider_subscription_id text default null
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
  v_intent public.automation_billing_checkout_intents%rowtype;
  v_account public.automation_billing_accounts%rowtype;
  v_existing public.automation_billing_payment_grants%rowtype;
  v_ledger_key text;
begin
  if p_provider not in ('paddle', 'pesapal', 'flutterwave')
     or p_provider_event_id is null or length(p_provider_event_id) not between 1 and 200
     or p_worker_id is null or length(p_worker_id) not between 1 and 120
     or p_merchant_reference is null or p_merchant_reference !~ '^AS-[A-F0-9]{32}$'
     or p_provider_transaction_id is null or length(p_provider_transaction_id) not between 1 and 200
     or p_amount_minor is null or p_amount_minor <= 0
     or p_currency is null or p_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid verified payment application' using errcode = '22023';
  end if;

  select * into v_event
    from public.automation_payment_provider_events
   where provider = p_provider and provider_event_id = p_provider_event_id
   for update;
  if not found then raise exception 'Verified payment event not found' using errcode = 'P0002'; end if;

  -- A retry after a successful commit is safe, even if the event is now terminal.
  select * into v_existing
    from public.automation_billing_payment_grants
   where provider = p_provider and provider_transaction_id = p_provider_transaction_id;
  if found then
    if v_existing.provider_event_id <> p_provider_event_id
       or v_existing.amount_minor <> p_amount_minor
       or v_existing.currency <> p_currency
       or v_existing.checkout_intent_id is distinct from (
         select id from public.automation_billing_checkout_intents
          where provider = p_provider and merchant_reference = p_merchant_reference
       ) then
      raise exception 'Payment transaction was reused with conflicting details' using errcode = '22023';
    end if;
    return true;
  end if;

  if v_event.status <> 'processing'
     or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then
    return false;
  end if;

  select * into v_intent
    from public.automation_billing_checkout_intents
   where provider = p_provider and merchant_reference = p_merchant_reference
   for update;
  if not found then raise exception 'Checkout reference is not recognized' using errcode = 'P0002'; end if;
  if v_intent.status <> 'pending' then
    raise exception 'Checkout intent is not awaiting payment' using errcode = '22023';
  end if;
  if v_intent.expected_amount_minor <> p_amount_minor
     or v_intent.expected_currency <> p_currency then
    raise exception 'Verified payment amount or currency does not match checkout terms' using errcode = '22023';
  end if;

  select * into v_account
    from public.automation_billing_accounts
   where user_id = v_intent.user_id
   for update;
  if not found then raise exception 'Billing account not found' using errcode = 'P0002'; end if;

  update public.automation_billing_accounts
     set plan_code = v_intent.plan_code,
         subscription_status = 'active',
         available_credits = available_credits + v_intent.included_credits,
         period_started_at = now(),
         period_ends_at = now() + interval '1 month',
         updated_at = now()
   where user_id = v_intent.user_id;

  insert into public.automation_billing_payment_grants(
    checkout_intent_id, user_id, provider, provider_event_id,
    provider_transaction_id, amount_minor, currency, credits_granted
  ) values (
    v_intent.id, v_intent.user_id, p_provider, p_provider_event_id,
    p_provider_transaction_id, p_amount_minor, p_currency, v_intent.included_credits
  );

  insert into public.automation_credit_ledger(
    user_id, event_type, credits_delta, available_after, reserved_after,
    idempotency_key, metadata
  ) values (
    v_intent.user_id, 'grant', v_intent.included_credits,
    v_account.available_credits + v_intent.included_credits,
    v_account.reserved_credits,
    'payment:' || p_provider || ':' || p_provider_transaction_id,
    jsonb_build_object(
      'provider', p_provider,
      'provider_event_id', p_provider_event_id,
      'provider_transaction_id', p_provider_transaction_id,
      'plan_code', v_intent.plan_code,
      'amount_minor', p_amount_minor,
      'currency', p_currency
    )
  );

  update public.automation_billing_checkout_intents
     set status = 'paid',
         provider_transaction_id = p_provider_transaction_id,
         provider_customer_id = p_provider_customer_id,
         provider_subscription_id = p_provider_subscription_id,
         paid_at = now()
   where id = v_intent.id;

  -- Payment grant and inbox completion commit atomically. If any validation or
  -- accounting operation fails, the inbox lease remains retryable.
  update public.automation_payment_provider_events
     set status = 'processed', processed_at = now(),
         lease_owner = null, lease_expires_at = null
   where id = v_event.id;
  return true;
end;
$$;

revoke all on function public.create_automation_billing_checkout_intent(uuid, text, text, text, bigint, text, bigint, timestamptz) from public, anon, authenticated;
revoke all on function public.apply_verified_automation_payment(text, text, text, text, text, bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.create_automation_billing_checkout_intent(uuid, text, text, text, bigint, text, bigint, timestamptz) to service_role;
grant execute on function public.apply_verified_automation_payment(text, text, text, text, text, bigint, text, text, text) to service_role;

comment on table public.automation_billing_checkout_intents is
  'Server-created checkout terms bind one customer, provider, plan, exact amount and currency to an opaque merchant reference.';
comment on table public.automation_billing_payment_grants is
  'Immutable idempotency records for verified payment transactions and their subscription credit grants.';
