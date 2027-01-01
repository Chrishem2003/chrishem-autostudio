-- Store only a provider-specific allowlist of verified facts for the payment worker.
-- The original raw webhook body is never persisted.
alter table public.automation_payment_provider_events
  add column if not exists normalized_data jsonb not null default '{}'::jsonb;

alter table public.automation_payment_provider_events
  add constraint automation_payment_event_normalized_data_object
  check (
    jsonb_typeof(normalized_data) = 'object'
    and octet_length(normalized_data::text) <= 16384
  );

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
  if not found then return false; end if;
  if v_event.status <> 'processing'
     or v_event.lease_owner <> p_worker_id
     or v_event.lease_expires_at <= now() then
    return false;
  end if;

  update public.automation_payment_provider_events
     set normalized_data = p_normalized_data
   where id = v_event.id;
  return true;
end;
$$;

revoke all on function public.store_automation_payment_event_facts(text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.store_automation_payment_event_facts(text, text, text, jsonb)
  to service_role;

comment on column public.automation_payment_provider_events.normalized_data is
  'Allowlisted verified provider facts only; never raw webhook bodies, credentials, card data or arbitrary payloads.';
