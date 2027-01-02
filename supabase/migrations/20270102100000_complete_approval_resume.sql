-- Faults found by walking pause -> approve -> resume against a real database.

-- 1. Step ids are the builder's text ids (n_abc). The column was a uuid pointing at
--    an unused table, so every live run failed to record its first step.
alter table public.run_step_logs drop constraint if exists run_step_logs_node_id_fkey;
alter table public.run_step_logs alter column node_id type text using node_id::text;

-- 2. A continuation records its own run, and usage is counted per run.
drop index if exists public.run_logs_execution_job_id_unique;
create index if not exists run_logs_execution_job_id_idx
  on public.run_logs (execution_job_id) where execution_job_id is not null;
alter table public.workflow_usage_events
  drop constraint if exists workflow_usage_events_execution_job_id_key;

-- 3. Pausing moves the job to needs_review, which the lease-expiry reconciliation
--    mistook for a crash and marked the waiting approval step failed. Only a run
--    still recorded as running was interrupted.
create or replace function public.reconcile_expired_execution_job_run()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _finished_at timestamptz := coalesce(new.finished_at, now());
begin
  if old.status = 'running' and new.status = 'needs_review' then
    update public.run_step_logs
       set status = 'failed',
           outcome_state = 'uncertain',
           error_detail = 'Worker lease expired before this step outcome was confirmed. Verify external effects before retrying.',
           output_snapshot = jsonb_build_object(
             'recoveryHint', 'Queue lease expired; this step may have caused an external side effect. Verify outcome before retrying.'
           )
     where run_id in (
       select r.id from public.run_logs r where r.execution_job_id = new.id and r.status = 'running'
     )
       and status = 'running';

    update public.run_logs
       set status = 'failed',
           finished_at = _finished_at,
           duration_ms = greatest(0, floor(extract(epoch from (_finished_at - started_at)) * 1000)::integer),
           error_summary = 'Worker lease expired. Inspect uncertain step outcomes and verify external effects before retrying.'
     where execution_job_id = new.id
       and status = 'running';
  end if;
  return new;
end;
$$;

-- 4. Put an authorised, unused approval's job back on the queue. Nothing else did.
create or replace function public.requeue_approved_execution_job(_approval_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  _job_id uuid;
begin
  select a.execution_job_id into _job_id
    from public.execution_approval_requests a
   where a.id = _approval_request_id
     and a.status = 'approved'
     and a.resume_authorized_at is not null
     and a.resume_consumed_at is null
   for update;
  if _job_id is null then return false; end if;

  -- Each approval costs one claim attempt; allow it, up to the table's limit of 10.
  update public.execution_jobs
     set status = 'queued',
         max_attempts = greatest(max_attempts, attempts + 1),
         available_at = now(),
         finished_at = null,
         last_error = null,
         updated_at = now()
   where id = _job_id
     and status = 'needs_review'
     and worker_token is null
     and attempts < 10;
  return found;
end;
$$;

revoke all on function public.requeue_approved_execution_job(uuid) from public, anon, authenticated;
grant execute on function public.requeue_approved_execution_job(uuid) to service_role;

-- 5. The decision guard rejected every later change to an approved request, so
--    resume could never be authorised or marked used. The expiry role check also
--    read a setting the current API layer does not provide.
create or replace function public.guard_execution_approval_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1
        from public.automations a
        join public.execution_jobs j on j.automation_id = a.id
       where a.id = new.automation_id
         and a.user_id = new.requested_by
         and a.user_id = new.assigned_to
         and j.id = new.execution_job_id
         and j.status = 'running'
         and (new.run_id is null or exists (
           select 1 from public.run_logs r
            where r.id = new.run_id
              and r.automation_id = a.id
              and r.execution_job_id = j.id
         ))
    ) then
      raise exception 'Approval request must belong to the automation owner and active job';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- The server sets each resume marker once on an approved request. Browser
    -- roles have no column grant for them. Nothing else may change.
    if old.status = 'approved'
      and (to_jsonb(new) - array['resume_authorized_at', 'resume_consumed_at', 'updated_at'])
        = (to_jsonb(old) - array['resume_authorized_at', 'resume_consumed_at', 'updated_at'])
      and (old.resume_authorized_at is null or new.resume_authorized_at = old.resume_authorized_at)
      and (old.resume_consumed_at is null or new.resume_consumed_at = old.resume_consumed_at) then
      return new;
    end if;
    if old.status <> 'pending' then
      raise exception 'Approval request is already decided';
    end if;
    if new.id <> old.id
      or new.automation_id <> old.automation_id
      or new.execution_job_id <> old.execution_job_id
      or new.run_id is distinct from old.run_id
      or new.workspace_id is distinct from old.workspace_id
      or new.step_index <> old.step_index
      or new.requested_by <> old.requested_by
      or new.assigned_to <> old.assigned_to
      or new.title <> old.title
      or new.summary <> old.summary
      or new.requested_action <> old.requested_action
      or new.resume_cursor <> old.resume_cursor
      or new.expires_at <> old.expires_at
      or new.created_at <> old.created_at then
      raise exception 'Approval request details are immutable';
    end if;

    -- Only the service-role expiry RPC may make an overdue request terminal
    -- without a human reviewer. Browser clients cannot manufacture this claim.
    if new.status = 'expired'
      and coalesce(
        nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
        current_setting('request.jwt.claim.role', true)) = 'service_role'
      and old.expires_at <= now() then
      new.decided_by := null;
      new.decided_at := now();
      new.decision_reason := 'Approval expired before a reviewer decision.';
      new.updated_at := now();
      return new;
    end if;

    if new.status not in ('approved', 'rejected') then
      raise exception 'Reviewer may only approve or reject a pending request';
    end if;
    if auth.uid() is null or auth.uid() <> old.assigned_to then
      raise exception 'Only the assigned reviewer may decide this request';
    end if;
    if old.expires_at <= now() then
      raise exception 'Approval request has expired';
    end if;
    new.decided_by := auth.uid();
    new.decided_at := now();
    new.updated_at := now();
    if new.status = 'rejected' and coalesce(length(trim(new.decision_reason)), 0) = 0 then
      raise exception 'A rejection reason is required';
    end if;
    if new.status = 'approved' then
      new.decision_reason := nullif(trim(new.decision_reason), '');
    end if;
    return new;
  end if;

  raise exception 'Unsupported approval operation';
end;
$$;

-- 6. The run slot closed at the pause, so the approved job was refused as over its limit.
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
  -- Only payments moved the period forward, so free accounts were refused every
  -- run after the month they signed up. Moves the dates only; adds no credits.
  if v_account.plan_code = 'free' and v_account.subscription_status = 'active'
     and v_account.period_ends_at <= now() then
    update public.automation_billing_accounts
       set period_started_at = date_trunc('month', now()),
           period_ends_at = date_trunc('month', now()) + interval '1 month',
           updated_at = now()
     where user_id = p_user_id
     returning * into v_account;
  end if;
  if v_account.user_id is null or v_account.subscription_status not in ('trialing', 'active')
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
    if v_existing.status = 'finished' then
      -- A paused run comes back once approved. It was already counted today.
      if not exists (
        select 1 from public.execution_approval_requests a
         where a.execution_job_id = p_job_id and a.status = 'approved'
           and a.resume_authorized_at is not null and a.resume_consumed_at is null
      ) then return false; end if;
      select count(*) into v_concurrent_runs
        from public.automation_execution_entitlements
       where user_id = p_user_id and status = 'running' and lease_expires_at > now();
      if v_concurrent_runs >= v_plan_limits.max_concurrent_runs then return false; end if;
      update public.automation_execution_entitlements
         set status = 'running', finished_at = null, lease_expires_at = now() + interval '5 minutes'
       where job_id = p_job_id;
      return true;
    end if;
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
