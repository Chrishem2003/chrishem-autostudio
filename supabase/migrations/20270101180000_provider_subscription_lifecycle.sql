-- Provider subscription mirror with timestamp-safe lifecycle transitions.
-- Provider notifications must be signature-verified before entering the inbox.
-- This migration never calls a provider API or initiates a customer charge.

create table if not exists public.automation_provider_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('paddle', 'pesapal', 'flutterwave')),
  provider_subscription_id text not null check (length(provider_subscription_id) between 1 and 200),
  provider_customer_id text,
  plan_code text not null check (plan_code in ('creator', 'pro', 'business', 'enterprise')),
  status text not null check (status in ('trialing', 'active', 'past_due', 'paused', 'canceled')),
  current_period_started_at timestamptz not null,
  current_period_ends_at timestamptz not null,
  cancel_at_period_end boolean not null default false,
  scheduled_change_at timestamptz,
  last_provider_event_at timestamptz not null,
  last_provider_event_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_subscription_id),
  constraint automation_provider_subscription_period_valid
    check (current_period_ends_at > current_period_started_at),
  constraint automation_provider_subscription_schedule_valid
    check (not cancel_at_period_end or scheduled_change_at is not null)
);

create index if not exists automation_provider_subscriptions_user_idx
  on public.automation_provider_subscriptions(user_id, updated_at desc);

create table if not exists public.automation_provider_subscription_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  provider_subscription_id text not null,
  occurred_at timestamptz not null,
  previous_status text,
  next_status text not null,
  applied boolean not null,
  ignored_reason text,
  recorded_at timestamptz not null default now(),
  unique (provider, provider_event_id),
  foreign key (provider, provider_event_id)
    references public.automation_payment_provider_events(provider, provider_event_id),
  constraint automation_subscription_event_ignore_valid
    check ((applied and ignored_reason is null) or (not applied and ignored_reason is not null))
);

create index if not exists automation_provider_subscription_events_history_idx
  on public.automation_provider_subscription_events(provider, provider_subscription_id, occurred_at desc);

alter table public.automation_provider_subscriptions enable row level security;
alter table public.automation_provider_subscription_events enable row level security;
revoke all on public.automation_provider_subscriptions from public, anon, authenticated;
revoke all on public.automation_provider_subscription_events from public, anon, authenticated;
grant all on public.automation_provider_subscriptions to service_role;
grant all on public.automation_provider_subscription_events to service_role;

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
    last_provider_event_at, last_provider_event_id
  ) values (
    new.user_id, new.provider, new.provider_subscription_id, new.provider_customer_id,
    new.plan_code, 'active', coalesce(new.paid_at, now()),
    coalesce(new.paid_at, now()) + interval '1 month',
    coalesce(new.paid_at, now()), 'checkout:' || new.merchant_reference
  ) on conflict (provider, provider_subscription_id) do nothing;

  select * into v_existing from public.automation_provider_subscriptions
   where provider = new.provider and provider_subscription_id = new.provider_subscription_id;
  if v_existing.user_id <> new.user_id then
    raise exception 'Provider subscription is already linked to another customer' using errcode = '23505';
  end if;
  return new;
end;
$$;

drop trigger if exists register_paid_automation_provider_subscription_trigger
  on public.automation_billing_checkout_intents;
create trigger register_paid_automation_provider_subscription_trigger
  after update of status on public.automation_billing_checkout_intents
  for each row when (new.status = 'paid' and old.status is distinct from 'paid')
  execute function public.register_paid_automation_provider_subscription();

revoke all on function public.register_paid_automation_provider_subscription() from public, anon, authenticated;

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

  if v_subscription.user_id is null then
    raise exception 'Provider subscription customer mapping is invalid' using errcode = '22023';
  end if;

  if p_occurred_at <= v_subscription.last_provider_event_at then
    v_applied := false;
    v_ignore_reason := 'stale_provider_event';
  else
    -- A cancellation scheduled for the end of the paid period remains entitled
    -- until that effective timestamp. Immediate cancellation revokes access now.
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
           period_started_at = p_current_period_started_at,
           period_ends_at = p_current_period_ends_at,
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

revoke all on function public.apply_automation_provider_subscription_event(text, text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.apply_automation_provider_subscription_event(text, text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz, timestamptz, text) to service_role;

comment on table public.automation_provider_subscriptions is
  'Minimal provider subscription state mirror, linked only from verified paid checkout and updated by authenticated, leased provider events.';
comment on table public.automation_provider_subscription_events is
  'Append-only audit trail of applied and ignored provider subscription events; event timestamps prevent stale deliveries from reverting state.';
