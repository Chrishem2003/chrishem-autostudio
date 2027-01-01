-- Paddle renewal accounting: subscription notifications never mint credits.
-- Only a provider-verified, completed recurring transaction can extend a paid period.

alter table public.automation_provider_subscriptions
  add column if not exists billing_amount_minor bigint,
  add column if not exists billing_currency text,
  add column if not exists included_credits bigint;

alter table public.automation_provider_subscriptions
  drop constraint if exists automation_provider_subscription_billing_terms_valid;
alter table public.automation_provider_subscriptions
  add constraint automation_provider_subscription_billing_terms_valid
  check (
    (billing_amount_minor is null and billing_currency is null and included_credits is null)
    or
    (billing_amount_minor > 0 and billing_currency ~ '^[A-Z]{3}$' and included_credits > 0)
  );

-- Recover recurring terms from the exact verified initial checkout. Rows without
-- an unambiguous paid checkout stay ineligible for automatic renewal grants.
update public.automation_provider_subscriptions s
   set billing_amount_minor = i.expected_amount_minor,
       billing_currency = i.expected_currency,
       included_credits = i.included_credits
  from public.automation_billing_checkout_intents i
 where i.provider = s.provider
   and i.provider_subscription_id = s.provider_subscription_id
   and i.status = 'paid'
   and s.billing_amount_minor is null;

create table if not exists public.automation_provider_renewal_invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider = 'paddle'),
  provider_subscription_id text not null,
  provider_event_id text not null,
  provider_transaction_id text not null,
  billing_period_started_at timestamptz not null,
  billing_period_ends_at timestamptz not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  credits_granted bigint not null check (credits_granted > 0),
  status text not null default 'applied' check (status = 'applied'),
  applied_at timestamptz not null default now(),
  unique (provider, provider_transaction_id),
  unique (provider, provider_event_id),
  unique (provider, provider_subscription_id, billing_period_started_at),
  foreign key (provider, provider_subscription_id)
    references public.automation_provider_subscriptions(provider, provider_subscription_id),
  constraint automation_provider_renewal_period_valid
    check (billing_period_ends_at > billing_period_started_at)
);

create index if not exists automation_provider_renewal_user_period_idx
  on public.automation_provider_renewal_invoices(user_id, billing_period_started_at desc);

alter table public.automation_provider_renewal_invoices enable row level security;
revoke all on public.automation_provider_renewal_invoices from public, anon, authenticated;
grant all on public.automation_provider_renewal_invoices to service_role;

-- Refresh the provider subscription mapping from the paid checkout's exact
-- original commercial terms when the first transaction activates the subscription.
create or replace function public.register_paid_automation_provider_subscription()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_existing public.automation_provider_subscriptions%rowtype;
begin
  if new.status <> 'paid' or new.provider_subscription_id is null then
    return new;
  end if;

  insert into public.automation_provider_subscriptions(
    user_id, provider, provider_subscription_id, provider_customer_id,
    plan_code, status, current_period_started_at, current_period_ends_at,
    last_provider_event_at, last_provider_event_id,
    billing_amount_minor, billing_currency, included_credits
  ) values (
    new.user_id, new.provider, new.provider_subscription_id, new.provider_customer_id,
    new.plan_code, 'active', coalesce(new.paid_at, now()),
    coalesce(new.paid_at, now()) + interval '1 month',
    coalesce(new.paid_at, now()), 'checkout:' || new.merchant_reference,
    new.expected_amount_minor, new.expected_currency, new.included_credits
  ) on conflict (provider, provider_subscription_id) do nothing;

  select * into v_existing from public.automation_provider_subscriptions
   where provider = new.provider and provider_subscription_id = new.provider_subscription_id
   for update;
  if v_existing.user_id <> new.user_id
     or v_existing.billing_amount_minor is distinct from new.expected_amount_minor
     or v_existing.billing_currency is distinct from new.expected_currency
     or v_existing.included_credits is distinct from new.included_credits then
    raise exception 'Provider subscription is already linked to conflicting customer or billing terms' using errcode = '23505';
  end if;
  return new;
end;
$$;

-- A subscription.updated webhook may announce the next billing period before
-- the renewal invoice is paid. Mirror provider state, but do not extend paid
-- entitlement dates until the recurring transaction has been verified below.
create or replace function public.apply_automation_provider_subscription_event(
  p_provider text,
  p_provider_event_id text,
  p_worker_id text,
  p_provider_subscription_id text,
  p_status text,
  p_plan_code text,
  p_current_period_started_at timestamptz,
  p_current_period_ends_at timestamptz,
  p_cancel_at_period_end boolean,
  p_scheduled_change_at timestamptz,
  p_occurred_at timestamptz,
  p_provider_customer_id text default null
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
  v_subscription public.automation_provider_subscriptions%rowtype;
  v_access_status text;
  v_applied boolean := true;
  v_ignore_reason text;
begin
  if p_provider not in ('paddle', 'pesapal', 'flutterwave')
     or p_provider_event_id is null or length(p_provider_event_id) not between 1 and 200
     or p_worker_id is null or length(p_worker_id) not between 1 and 120
     or p_provider_subscription_id is null or length(p_provider_subscription_id) not between 1 and 200
     or p_status not in ('trialing', 'active', 'past_due', 'paused', 'canceled')
     or p_plan_code not in ('creator', 'pro', 'business', 'enterprise')
     or p_current_period_started_at is null or p_current_period_ends_at is null
     or p_current_period_ends_at <= p_current_period_started_at
     or p_cancel_at_period_end is null or p_occurred_at is null
     or (p_cancel_at_period_end and p_scheduled_change_at is null) then
    raise exception 'Invalid provider subscription state' using errcode = '22023';
  end if;

  select * into v_event from public.automation_payment_provider_events
   where provider = p_provider and provider_event_id = p_provider_event_id
   for update;
  if not found or v_event.status <> 'processing'
     or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then
    return false;
  end if;

  select * into v_subscription from public.automation_provider_subscriptions
   where provider = p_provider and provider_subscription_id = p_provider_subscription_id
   for update;
  if not found then
    raise exception 'Provider subscription is not linked to a verified customer checkout' using errcode = 'P0002';
  end if;
  if v_subscription.user_id is null
     or (p_provider_customer_id is not null and v_subscription.provider_customer_id is not null
         and p_provider_customer_id <> v_subscription.provider_customer_id) then
    raise exception 'Provider subscription customer mapping is invalid' using errcode = '22023';
  end if;

  if p_occurred_at <= v_subscription.last_provider_event_at then
    v_applied := false;
    v_ignore_reason := 'stale_provider_event';
  else
    v_access_status := case
      when p_status = 'canceled'
       and p_scheduled_change_at is not null
       and p_scheduled_change_at > now() then 'active'
      else p_status
    end;

    update public.automation_provider_subscriptions
       set provider_customer_id = coalesce(p_provider_customer_id, provider_customer_id),
           plan_code = p_plan_code,
           status = p_status,
           current_period_started_at = p_current_period_started_at,
           current_period_ends_at = p_current_period_ends_at,
           cancel_at_period_end = p_cancel_at_period_end,
           scheduled_change_at = p_scheduled_change_at,
           last_provider_event_at = p_occurred_at,
           last_provider_event_id = p_provider_event_id,
           updated_at = now()
     where id = v_subscription.id;

    update public.automation_billing_accounts
       set plan_code = p_plan_code,
           subscription_status = v_access_status,
           updated_at = now()
     where user_id = v_subscription.user_id;
  end if;

  insert into public.automation_provider_subscription_events(
    provider, provider_event_id, provider_subscription_id, occurred_at,
    previous_status, next_status, applied, ignored_reason
  ) values (
    p_provider, p_provider_event_id, p_provider_subscription_id, p_occurred_at,
    v_subscription.status, p_status, v_applied, v_ignore_reason
  );

  update public.automation_payment_provider_events
     set status = case when v_applied then 'processed' else 'ignored' end,
         processed_at = now(), lease_owner = null, lease_expires_at = null
   where id = v_event.id;

  return v_applied;
end;
$$;

revoke all on function public.apply_automation_provider_subscription_event(text, text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.apply_automation_provider_subscription_event(text, text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, timestamptz, text)
  to service_role;

create or replace function public.claim_next_automation_renewal_event(
  p_worker_id text,
  p_lease_seconds integer default 120
) returns table (
  provider_event_id text,
  provider_transaction_id text,
  provider_subscription_id text,
  provider_customer_id text,
  plan_code text,
  billing_amount_minor bigint,
  billing_currency text,
  included_credits bigint,
  subscription_period_started_at timestamptz,
  subscription_period_ends_at timestamptz,
  normalized_data jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
  v_subscription public.automation_provider_subscriptions%rowtype;
  v_transaction jsonb;
begin
  if p_worker_id is null or length(p_worker_id) not between 1 and 120
     or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
    raise exception 'Invalid renewal worker lease' using errcode = '22023';
  end if;

  select e.* into v_event
    from public.automation_payment_provider_events e
   where e.provider = 'paddle'
     and e.event_type = 'transaction.completed'
     and e.normalized_data #>> '{transaction,subscriptionId}' is not null
     and e.normalized_data #>> '{transaction,merchantReference}' is null
     and (
       e.status = 'received'
       or (e.status = 'processing' and e.lease_expires_at <= now())
     )
   order by e.received_at asc, e.id asc
   for update skip locked
   limit 1;

  if not found then return; end if;

  v_transaction := v_event.normalized_data -> 'transaction';
  select s.* into v_subscription
    from public.automation_provider_subscriptions s
   where s.provider = 'paddle'
     and s.provider_subscription_id = v_transaction ->> 'subscriptionId'
   for update;

  if not found or v_subscription.billing_amount_minor is null
     or v_subscription.billing_currency is null
     or v_subscription.included_credits is null then
    -- Claim it so the worker can safely mark an unmapped renewal for manual review.
    null;
  end if;

  update public.automation_payment_provider_events e
     set status = 'processing',
         attempt_count = e.attempt_count + 1,
         lease_owner = p_worker_id,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         last_error_code = null
   where e.id = v_event.id
   returning e.* into v_event;

  return query select
    v_event.provider_event_id,
    v_transaction ->> 'id',
    v_transaction ->> 'subscriptionId',
    v_subscription.provider_customer_id,
    v_subscription.plan_code,
    v_subscription.billing_amount_minor,
    v_subscription.billing_currency,
    v_subscription.included_credits,
    v_subscription.current_period_started_at,
    v_subscription.current_period_ends_at,
    v_event.normalized_data;
end;
$$;

revoke all on function public.claim_next_automation_renewal_event(text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_next_automation_renewal_event(text, integer)
  to service_role;

create or replace function public.apply_verified_automation_renewal(
  p_provider_event_id text,
  p_worker_id text,
  p_provider_transaction_id text,
  p_provider_subscription_id text,
  p_provider_customer_id text,
  p_amount_minor bigint,
  p_currency text,
  p_period_started_at timestamptz,
  p_period_ends_at timestamptz
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
  v_subscription public.automation_provider_subscriptions%rowtype;
  v_account public.automation_billing_accounts%rowtype;
  v_existing public.automation_provider_renewal_invoices%rowtype;
begin
  if p_provider_event_id is null or p_worker_id is null
     or p_provider_transaction_id is null or p_provider_subscription_id is null
     or p_provider_customer_id is null
     or p_amount_minor is null or p_amount_minor <= 0
     or p_currency is null or p_currency !~ '^[A-Z]{3}$'
     or p_period_started_at is null or p_period_ends_at is null
     or p_period_ends_at <= p_period_started_at then
    raise exception 'Invalid verified renewal application' using errcode = '22023';
  end if;

  select * into v_event
    from public.automation_payment_provider_events
   where provider = 'paddle' and provider_event_id = p_provider_event_id
   for update;
  if not found then raise exception 'Renewal event not found' using errcode = 'P0002'; end if;

  select * into v_existing
    from public.automation_provider_renewal_invoices
   where provider = 'paddle' and provider_transaction_id = p_provider_transaction_id;
  if found then
    if v_existing.provider_event_id <> p_provider_event_id
       or v_existing.provider_subscription_id <> p_provider_subscription_id
       or v_existing.amount_minor <> p_amount_minor
       or v_existing.currency <> p_currency
       or v_existing.billing_period_started_at <> p_period_started_at
       or v_existing.billing_period_ends_at <> p_period_ends_at then
      raise exception 'Renewal transaction was replayed with conflicting facts' using errcode = '22023';
    end if;
    return true;
  end if;

  if v_event.status <> 'processing' or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then
    return false;
  end if;

  select * into v_subscription
    from public.automation_provider_subscriptions
   where provider = 'paddle' and provider_subscription_id = p_provider_subscription_id
   for update;
  if not found then raise exception 'Renewal subscription mapping not found' using errcode = 'P0002'; end if;

  if v_subscription.user_id is null
     or v_subscription.provider_customer_id is distinct from p_provider_customer_id
     or v_subscription.billing_amount_minor is distinct from p_amount_minor
     or v_subscription.billing_currency is distinct from p_currency
     or v_subscription.included_credits is null
     or v_subscription.status not in ('active', 'past_due')
     or p_period_started_at < v_subscription.current_period_started_at
     or p_period_ends_at < v_subscription.current_period_ends_at then
    raise exception 'Verified renewal does not match the stored subscription contract' using errcode = '22023';
  end if;

  select * into v_account
    from public.automation_billing_accounts
   where user_id = v_subscription.user_id
   for update;
  if not found then raise exception 'Billing account not found' using errcode = 'P0002'; end if;
  if p_period_started_at < v_account.period_started_at
     or p_period_ends_at <= v_account.period_ends_at then
    raise exception 'Renewal period is stale or does not advance paid entitlement' using errcode = '22023';
  end if;

  -- A completed renewal can arrive before its subscription.updated notification.
  -- The verified transaction period is authoritative and may safely advance the mirror.
  update public.automation_provider_subscriptions
     set current_period_started_at = p_period_started_at,
         current_period_ends_at = p_period_ends_at,
         status = 'active',
         updated_at = now()
   where id = v_subscription.id;

  insert into public.automation_provider_renewal_invoices(
    user_id, provider, provider_subscription_id, provider_event_id,
    provider_transaction_id, billing_period_started_at, billing_period_ends_at,
    amount_minor, currency, credits_granted
  ) values (
    v_subscription.user_id, 'paddle', p_provider_subscription_id, p_provider_event_id,
    p_provider_transaction_id, p_period_started_at, p_period_ends_at,
    p_amount_minor, p_currency, v_subscription.included_credits
  );

  update public.automation_billing_accounts
     set plan_code = v_subscription.plan_code,
         subscription_status = 'active',
         available_credits = available_credits + v_subscription.included_credits,
         period_started_at = p_period_started_at,
         period_ends_at = p_period_ends_at,
         updated_at = now()
   where user_id = v_subscription.user_id;

  insert into public.automation_credit_ledger(
    user_id, event_type, credits_delta, available_after, reserved_after,
    idempotency_key, metadata
  ) values (
    v_subscription.user_id, 'grant', v_subscription.included_credits,
    v_account.available_credits + v_subscription.included_credits,
    v_account.reserved_credits,
    'renewal:paddle:' || p_provider_transaction_id,
    jsonb_build_object(
      'provider', 'paddle',
      'provider_event_id', p_provider_event_id,
      'provider_transaction_id', p_provider_transaction_id,
      'provider_subscription_id', p_provider_subscription_id,
      'plan_code', v_subscription.plan_code,
      'amount_minor', p_amount_minor,
      'currency', p_currency,
      'billing_period_started_at', p_period_started_at,
      'billing_period_ends_at', p_period_ends_at
    )
  );

  update public.automation_payment_provider_events
     set status = 'processed', processed_at = now(),
         lease_owner = null, lease_expires_at = null
   where id = v_event.id;
  return true;
end;
$$;

revoke all on function public.apply_verified_automation_renewal(text, text, text, text, text, bigint, text, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.apply_verified_automation_renewal(text, text, text, text, text, bigint, text, timestamptz, timestamptz)
  to service_role;

comment on table public.automation_provider_renewal_invoices is
  'Immutable, idempotent Paddle renewal receipts. Credits and paid-period extensions are granted atomically only after authoritative completed-transaction verification.';
