-- Once normalized facts are safely persisted, release the intake lease so the
-- payment or subscription worker can claim the durable event immediately.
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
  v_allowed_keys text[] := array[
    'eventType', 'transaction', 'subscription', 'pesapalNotice'
  ];
begin
  if p_provider not in ('paddle', 'pesapal', 'flutterwave')
     or p_provider_event_id is null
     or p_worker_id is null
     or p_normalized_data is null
     or jsonb_typeof(p_normalized_data) <> 'object'
     or octet_length(p_normalized_data::text) > 16384
     or exists (
       select 1 from jsonb_object_keys(p_normalized_data) as keys(key)
       where keys.key <> all(v_allowed_keys)
     ) then
    raise exception 'Invalid normalized payment event facts' using errcode = '22023';
  end if;

  select * into v_event
    from public.automation_payment_provider_events
   where provider = p_provider and provider_event_id = p_provider_event_id
   for update;
  if not found or v_event.status <> 'processing'
     or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then
    return false;
  end if;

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

-- Atomic leasing for the payment-success events that can fulfil a checkout.
-- Subscription lifecycle notifications are intentionally left for the dedicated
-- subscription reconciler; they must never be mistaken for a paid transaction.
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

comment on function public.claim_next_automation_payment_event(text, integer) is
  'Claims one verified payment-success event with SKIP LOCKED lease fencing; subscription notifications are handled by a separate lifecycle worker.';
