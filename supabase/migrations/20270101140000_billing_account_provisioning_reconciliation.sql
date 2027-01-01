-- Provision a baseline free billing account for every new identity and make
-- abandoned reservations visible for explicit, evidence-based reconciliation.
create or replace function public.provision_automation_billing_account()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.automation_billing_accounts(user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists provision_automation_billing_account_after_signup on auth.users;
create trigger provision_automation_billing_account_after_signup
  after insert on auth.users
  for each row execute function public.provision_automation_billing_account();

revoke all on function public.provision_automation_billing_account() from public, anon, authenticated;

create table if not exists public.automation_credit_reconciliation (
  reservation_id uuid primary key references public.automation_credit_reservations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'resolved')),
  reason text not null default 'Reservation exceeded the reconciliation age threshold',
  discovered_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution_key text,
  resolution text check (resolution in ('settled', 'released')),
  constraint automation_credit_reconciliation_resolution_valid check (
    (status = 'pending' and resolved_at is null and resolution_key is null and resolution is null)
    or (status = 'resolved' and resolved_at is not null and length(resolution_key) between 8 and 160 and resolution is not null)
  )
);

create index if not exists automation_credit_reconciliation_pending_idx
  on public.automation_credit_reconciliation(discovered_at)
  where status = 'pending';

alter table public.automation_credit_reconciliation enable row level security;
revoke all on public.automation_credit_reconciliation from public, anon, authenticated;
grant all on public.automation_credit_reconciliation to service_role;

create or replace function public.flag_stale_automation_credit_reservations(
  p_stale_after interval default interval '1 hour'
) returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_count integer;
begin
  if p_stale_after is null or p_stale_after < interval '5 minutes' or p_stale_after > interval '30 days' then
    raise exception 'Stale reservation threshold must be between 5 minutes and 30 days' using errcode = '22023';
  end if;

  insert into public.automation_credit_reconciliation(reservation_id, user_id)
  select r.id, r.user_id
    from public.automation_credit_reservations r
   where r.status = 'reserved'
     and r.created_at < now() - p_stale_after
  on conflict (reservation_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.resolve_automation_credit_reconciliation(
  p_user_id uuid,
  p_reservation_id uuid,
  p_actual_credits bigint,
  p_confirmed_no_side_effects boolean,
  p_resolution_key text
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_item public.automation_credit_reconciliation%rowtype;
  v_resolution text;
begin
  if p_user_id is null or p_reservation_id is null
     or p_actual_credits is null or p_actual_credits < 0
     or p_confirmed_no_side_effects is null
     or p_resolution_key is null or length(p_resolution_key) not between 8 and 160 then
    raise exception 'Invalid reconciliation request' using errcode = '22023';
  end if;
  if p_confirmed_no_side_effects and p_actual_credits <> 0 then
    raise exception 'A no-side-effect resolution must settle zero credits' using errcode = '22023';
  end if;

  select * into v_item
    from public.automation_credit_reconciliation
   where reservation_id = p_reservation_id and user_id = p_user_id
   for update;
  if not found then raise exception 'Reconciliation item not found' using errcode = 'P0002'; end if;
  if v_item.status = 'resolved' then
    if v_item.resolution_key <> p_resolution_key then
      raise exception 'Reconciliation item already resolved with another key' using errcode = '22023';
    end if;
    return true;
  end if;

  if p_confirmed_no_side_effects then
    perform public.release_automation_credits(p_user_id, p_reservation_id);
    v_resolution := 'released';
  else
    perform public.settle_automation_credits(p_user_id, p_reservation_id, p_actual_credits, null);
    v_resolution := 'settled';
  end if;

  update public.automation_credit_reconciliation
     set status = 'resolved', resolved_at = now(),
         resolution_key = p_resolution_key, resolution = v_resolution
   where reservation_id = p_reservation_id;
  return true;
end;
$$;

revoke all on function public.flag_stale_automation_credit_reservations(interval) from public, anon, authenticated;
revoke all on function public.resolve_automation_credit_reconciliation(uuid, uuid, bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.flag_stale_automation_credit_reservations(interval) to service_role;
grant execute on function public.resolve_automation_credit_reconciliation(uuid, uuid, bigint, boolean, text) to service_role;

comment on table public.automation_credit_reconciliation is
  'Stale reservations require explicit evidence-based resolution; age alone never releases customer credits.';
