-- Durable, idempotent inbox for verified payment-provider notifications.
-- The application must verify each provider signature before calling these RPCs.
-- Raw webhook bodies are deliberately not persisted; only a SHA-256 fingerprint
-- and the minimal event envelope are retained.
create table if not exists public.automation_payment_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null check (provider in ('paddle', 'pesapal', 'flutterwave')),
  provider_event_id text not null check (length(provider_event_id) between 1 and 200),
  event_type text not null check (length(event_type) between 1 and 160),
  provider_created_at timestamptz,
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'received'
    check (status in ('received', 'processing', 'processed', 'ignored')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  lease_owner text,
  lease_expires_at timestamptz,
  last_error_code text check (last_error_code is null or length(last_error_code) <= 80),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, provider_event_id),
  constraint automation_payment_event_lease_valid check (
    (status = 'processing' and lease_owner is not null and lease_expires_at is not null)
    or (status <> 'processing' and lease_owner is null and lease_expires_at is null)
  ),
  constraint automation_payment_event_terminal_valid check (
    (status in ('processed', 'ignored') and processed_at is not null)
    or (status in ('received', 'processing') and processed_at is null)
  )
);

create index if not exists automation_payment_events_pending_idx
  on public.automation_payment_provider_events(received_at)
  where status in ('received', 'processing');

alter table public.automation_payment_provider_events enable row level security;
revoke all on public.automation_payment_provider_events from public, anon, authenticated;
grant all on public.automation_payment_provider_events to service_role;

create or replace function public.claim_automation_payment_event(
  p_provider text,
  p_provider_event_id text,
  p_event_type text,
  p_provider_created_at timestamptz,
  p_payload_sha256 text,
  p_worker_id text,
  p_lease_seconds integer default 60
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
begin
  if p_provider not in ('paddle', 'pesapal', 'flutterwave')
     or p_provider_event_id is null or length(p_provider_event_id) not between 1 and 200
     or p_event_type is null or length(p_event_type) not between 1 and 160
     or p_payload_sha256 is null or p_payload_sha256 !~ '^[a-f0-9]{64}$'
     or p_worker_id is null or length(p_worker_id) not between 1 and 120
     or p_lease_seconds is null or p_lease_seconds not between 15 and 600 then
    raise exception 'Invalid payment event claim' using errcode = '22023';
  end if;

  insert into public.automation_payment_provider_events(
    provider, provider_event_id, event_type, provider_created_at, payload_sha256
  ) values (
    p_provider, p_provider_event_id, p_event_type, p_provider_created_at, p_payload_sha256
  ) on conflict (provider, provider_event_id) do nothing;

  select * into v_event
    from public.automation_payment_provider_events
   where provider = p_provider and provider_event_id = p_provider_event_id
   for update;

  if v_event.payload_sha256 <> p_payload_sha256 or v_event.event_type <> p_event_type then
    raise exception 'Payment event identity was reused with different content' using errcode = '22023';
  end if;

  if v_event.status in ('processed', 'ignored') then
    return 'duplicate';
  end if;
  if v_event.status = 'processing' and v_event.lease_expires_at > now() then
    return 'in_progress';
  end if;

  update public.automation_payment_provider_events
     set status = 'processing',
         attempt_count = attempt_count + 1,
         lease_owner = p_worker_id,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         last_error_code = null
   where id = v_event.id;
  return 'claimed';
end;
$$;

create or replace function public.complete_automation_payment_event(
  p_provider text,
  p_provider_event_id text,
  p_worker_id text,
  p_outcome text
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
begin
  if p_provider is null or p_provider_event_id is null or p_worker_id is null
     or p_outcome not in ('processed', 'ignored') then
    raise exception 'Invalid payment event completion' using errcode = '22023';
  end if;

  select * into v_event
    from public.automation_payment_provider_events
   where provider = p_provider and provider_event_id = p_provider_event_id
   for update;
  if not found then return false; end if;
  if v_event.status = p_outcome then return true; end if;
  if v_event.status in ('processed', 'ignored') then return false; end if;
  if v_event.status <> 'processing' or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then
    return false;
  end if;

  update public.automation_payment_provider_events
     set status = p_outcome, processed_at = now(),
         lease_owner = null, lease_expires_at = null
   where id = v_event.id;
  return true;
end;
$$;

create or replace function public.fail_automation_payment_event(
  p_provider text,
  p_provider_event_id text,
  p_worker_id text,
  p_error_code text
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event public.automation_payment_provider_events%rowtype;
begin
  if p_provider is null or p_provider_event_id is null or p_worker_id is null
     or p_error_code is null or length(p_error_code) not between 1 and 80 then
    raise exception 'Invalid payment event failure' using errcode = '22023';
  end if;

  select * into v_event
    from public.automation_payment_provider_events
   where provider = p_provider and provider_event_id = p_provider_event_id
   for update;
  if not found or v_event.status <> 'processing'
     or v_event.lease_owner <> p_worker_id or v_event.lease_expires_at <= now() then
    return false;
  end if;

  update public.automation_payment_provider_events
     set status = 'received', lease_owner = null, lease_expires_at = null,
         last_error_code = p_error_code
   where id = v_event.id;
  return true;
end;
$$;

revoke all on function public.claim_automation_payment_event(text, text, text, timestamptz, text, text, integer) from public, anon, authenticated;
revoke all on function public.complete_automation_payment_event(text, text, text, text) from public, anon, authenticated;
revoke all on function public.fail_automation_payment_event(text, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_automation_payment_event(text, text, text, timestamptz, text, text, integer) to service_role;
grant execute on function public.complete_automation_payment_event(text, text, text, text) to service_role;
grant execute on function public.fail_automation_payment_event(text, text, text, text) to service_role;

comment on table public.automation_payment_provider_events is
  'Minimal durable inbox for payment events after provider signature verification. Raw payloads and payment credentials are not stored.';
