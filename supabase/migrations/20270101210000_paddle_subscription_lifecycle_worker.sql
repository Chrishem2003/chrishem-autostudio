-- Dedicated Paddle subscription lifecycle reconciler.
-- It claims only subscription.* notifications and uses Paddle's API as authority.
-- It does not grant renewal credits; those require a separately verified invoice.

create or replace function public.claim_next_automation_subscription_event(
  p_worker_id text,
  p_lease_seconds integer default 120
) returns table (
  provider text,
  provider_event_id text,
  event_type text,
  provider_created_at timestamptz,
  normalized_data jsonb,
  provider_subscription_id text,
  provider_customer_id text,
  plan_code text,
  current_period_started_at timestamptz,
  current_period_ends_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
  v_subscription public.automation_provider_subscriptions%rowtype;
  v_subscription_id text;
begin
  if p_worker_id is null or length(p_worker_id) not between 1 and 120
     or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
    raise exception 'Invalid subscription worker lease' using errcode = '22023';
  end if;

  select e.* into v_event
    from public.automation_payment_provider_events e
   where e.provider = 'paddle'
     and e.event_type like 'subscription.%'
     and e.normalized_data #>> '{subscription,id}' is not null
     and (
       e.status = 'received'
       or (e.status = 'processing' and e.lease_expires_at <= now())
     )
   order by e.received_at asc, e.id asc
   for update skip locked
   limit 1;

  if not found then return; end if;

  v_subscription_id := v_event.normalized_data #>> '{subscription,id}';
  select s.* into v_subscription
    from public.automation_provider_subscriptions s
   where s.provider = 'paddle'
     and s.provider_subscription_id = v_subscription_id;

  update public.automation_payment_provider_events e
     set status = 'processing',
         attempt_count = e.attempt_count + 1,
         lease_owner = p_worker_id,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         last_error_code = null
   where e.id = v_event.id
   returning e.* into v_event;

  return query select
    v_event.provider,
    v_event.provider_event_id,
    v_event.event_type,
    v_event.provider_created_at,
    v_event.normalized_data,
    v_subscription_id,
    v_subscription.provider_customer_id,
    v_subscription.plan_code,
    v_subscription.current_period_started_at,
    v_subscription.current_period_ends_at;
end;
$$;

revoke all on function public.claim_next_automation_subscription_event(text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_next_automation_subscription_event(text, integer)
  to service_role;

comment on function public.claim_next_automation_subscription_event(text, integer) is
  'Claims one Paddle subscription lifecycle event with SKIP LOCKED lease fencing and returns the verified-checkout subscription mapping.';

-- Subscription notifications are not payment-success events. Keep the payment
-- worker from retrying them forever or treating them as checkout transactions.
create or replace function public.claim_next_automation_payment_event(
  p_worker_id text,
  p_lease_seconds integer default 120
) returns table (
  provider text,
  provider_event_id text,
  event_type text,
  provider_created_at timestamptz,
  payload_sha256 text,
  normalized_data jsonb,
  attempt_count integer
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
    raise exception 'Invalid payment worker lease' using errcode = '22023';
  end if;

  select e.* into v_event
    from public.automation_payment_provider_events e
   where e.event_type in ('transaction.completed', 'charge.completed')
     and e.normalized_data <> '{}'::jsonb
     -- Paddle renewal transactions have subscription_id but no checkout merchant reference.
     -- Leave them for the dedicated renewal-accounting worker instead of retrying them as new checkouts.
     and (e.provider <> 'paddle' or e.normalized_data #>> '{transaction,merchantReference}' is not null)
     and (
       e.status = 'received'
       or (e.status = 'processing' and e.lease_expires_at <= now())
     )
   order by e.received_at asc, e.id asc
   for update skip locked
   limit 1;

  if not found then return; end if;

  update public.automation_payment_provider_events e
     set status = 'processing',
         attempt_count = e.attempt_count + 1,
         lease_owner = p_worker_id,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         last_error_code = null
   where e.id = v_event.id
   returning e.* into v_event;

  return query select
    v_event.provider,
    v_event.provider_event_id,
    v_event.event_type,
    v_event.provider_created_at,
    v_event.payload_sha256,
    v_event.normalized_data,
    v_event.attempt_count;
end;
$$;

revoke all on function public.claim_next_automation_payment_event(text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_next_automation_payment_event(text, integer)
  to service_role;


-- Prevent recurring Paddle transactions from entering the first-checkout
-- fulfilment path. They carry subscription_id and billing_period, not the
-- merchant_reference created for a first checkout. A dedicated renewal worker
-- must verify and account for them instead.
create or replace function public.claim_next_automation_payment_event(
  p_worker_id text,
  p_lease_seconds integer default 120
) returns table (
  provider text,
  provider_event_id text,
  event_type text,
  provider_created_at timestamptz,
  payload_sha256 text,
  normalized_data jsonb,
  attempt_count integer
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
    raise exception 'Invalid payment worker lease' using errcode = '22023';
  end if;

  select e.* into v_event
    from public.automation_payment_provider_events e
   where e.event_type in ('transaction.completed', 'charge.completed')
     and e.normalized_data <> '{}'::jsonb
     and (
       e.provider <> 'paddle'
       or e.normalized_data #>> '{transaction,merchantReference}' is not null
     )
     and (
       e.status = 'received'
       or (e.status = 'processing' and e.lease_expires_at <= now())
     )
   order by e.received_at asc, e.id asc
   for update skip locked
   limit 1;

  if not found then return; end if;

  update public.automation_payment_provider_events e
     set status = 'processing',
         attempt_count = e.attempt_count + 1,
         lease_owner = p_worker_id,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         last_error_code = null
   where e.id = v_event.id
   returning e.* into v_event;

  return query select
    v_event.provider,
    v_event.provider_event_id,
    v_event.event_type,
    v_event.provider_created_at,
    v_event.payload_sha256,
    v_event.normalized_data,
    v_event.attempt_count;
end;
$$;

revoke all on function public.claim_next_automation_payment_event(text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_next_automation_payment_event(text, integer)
  to service_role;
