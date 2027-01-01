-- Enforce plan limits at the durable execution boundary. This is separate from
-- credit reservation: an execution must first claim a bounded, expiring slot.
create table if not exists public.automation_execution_entitlements (
  job_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  automation_id uuid not null references public.automations(id) on delete cascade,
  started_at timestamptz not null default now(),
  lease_expires_at timestamptz not null,
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'finished')),
  constraint automation_execution_entitlement_state_valid check (
    (status = 'running' and finished_at is null)
    or (status = 'finished' and finished_at is not null)
  )
);

create index if not exists automation_execution_entitlements_user_day_idx
  on public.automation_execution_entitlements(user_id, started_at desc);
create index if not exists automation_execution_entitlements_user_active_idx
  on public.automation_execution_entitlements(user_id, lease_expires_at)
  where status = 'running';

alter table public.automation_execution_entitlements enable row level security;
revoke all on public.automation_execution_entitlements from public, anon, authenticated;
grant all on public.automation_execution_entitlements to service_role;

create or replace function public.claim_automation_execution_entitlement(
  p_user_id uuid,
  p_automation_id uuid,
  p_job_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account public.automation_billing_accounts%rowtype;
  v_plan_limits record;
  v_active_workflows bigint;
  v_runs_today bigint;
  v_concurrent_runs bigint;
  v_existing public.automation_execution_entitlements%rowtype;
begin
  if p_user_id is null or p_automation_id is null or p_job_id is null then
    raise exception 'Invalid execution entitlement request' using errcode = '22023';
  end if;

  select * into v_account
    from public.automation_billing_accounts
   where user_id = p_user_id
   for update;
  if not found or v_account.subscription_status not in ('trialing', 'active')
     or v_account.period_ends_at <= now() then
    return false;
  end if;

  select * into v_plan_limits from (values
    ('free', 3::bigint, 25::bigint, 1::bigint),
    ('creator', 20::bigint, 250::bigint, 2::bigint),
    ('pro', 100::bigint, 2000::bigint, 5::bigint),
    ('business', 500::bigint, 10000::bigint, 20::bigint),
    ('enterprise', 10000::bigint, 100000::bigint, 100::bigint)
  ) as limits(plan_code, max_workflows, max_daily_runs, max_concurrent_runs)
  where plan_code = v_account.plan_code;
  if not found then return false; end if;

  select * into v_existing from public.automation_execution_entitlements
   where job_id = p_job_id for update;
  if found then
    if v_existing.user_id <> p_user_id or v_existing.automation_id <> p_automation_id then
      raise exception 'Execution job entitlement identity mismatch' using errcode = '22023';
    end if;
    if v_existing.status = 'finished' then return false; end if;
    if v_existing.lease_expires_at <= now() then
      select count(*) into v_concurrent_runs
        from public.automation_execution_entitlements
       where user_id = p_user_id and job_id <> p_job_id
         and status = 'running' and lease_expires_at > now();
      if v_concurrent_runs >= v_plan_limits.max_concurrent_runs then return false; end if;
    end if;
    update public.automation_execution_entitlements
       set lease_expires_at = now() + interval '5 minutes'
     where job_id = p_job_id;
    return true;
  end if;

  select count(*) into v_active_workflows
    from public.automations
   where user_id = p_user_id and status = 'live';
  if v_active_workflows > v_plan_limits.max_workflows then return false; end if;

  select count(*) into v_runs_today
    from public.automation_execution_entitlements
   where user_id = p_user_id
     and started_at >= date_trunc('day', now())
     and started_at < date_trunc('day', now()) + interval '1 day';
  if v_runs_today >= v_plan_limits.max_daily_runs then return false; end if;

  select count(*) into v_concurrent_runs
    from public.automation_execution_entitlements
   where user_id = p_user_id
     and status = 'running'
     and lease_expires_at > now();
  if v_concurrent_runs >= v_plan_limits.max_concurrent_runs then return false; end if;

  insert into public.automation_execution_entitlements(
    job_id, user_id, automation_id, lease_expires_at
  ) values (p_job_id, p_user_id, p_automation_id, now() + interval '5 minutes');
  return true;
end;
$$;

create or replace function public.heartbeat_automation_execution_entitlement(
  p_user_id uuid,
  p_job_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.automation_execution_entitlements
     set lease_expires_at = now() + interval '5 minutes'
   where job_id = p_job_id and user_id = p_user_id
     and status = 'running' and lease_expires_at > now();
  return found;
end;
$$;

create or replace function public.finish_automation_execution_entitlement(
  p_user_id uuid,
  p_job_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.automation_execution_entitlements
     set status = 'finished', finished_at = now(), lease_expires_at = now()
   where job_id = p_job_id and user_id = p_user_id and status = 'running';
  return found;
end;
$$;

revoke all on function public.claim_automation_execution_entitlement(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.heartbeat_automation_execution_entitlement(uuid, uuid) from public, anon, authenticated;
revoke all on function public.finish_automation_execution_entitlement(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_automation_execution_entitlement(uuid, uuid, uuid) to service_role;
grant execute on function public.heartbeat_automation_execution_entitlement(uuid, uuid) to service_role;
grant execute on function public.finish_automation_execution_entitlement(uuid, uuid) to service_role;
