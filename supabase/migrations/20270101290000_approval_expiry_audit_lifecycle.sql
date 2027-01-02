-- Expire abandoned approval requests through an auditable, bounded service operation.
-- Expiry is a terminal decision state; it never authorizes workflow continuation.

create or replace function public.record_execution_approval_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.execution_approval_events
      (approval_request_id, automation_id, actor_id, event_type)
    values (new.id, new.automation_id, new.requested_by, 'requested');
    return new;
  end if;

  if old.status = 'pending' and new.status in ('approved', 'rejected', 'expired', 'cancelled') then
    insert into public.execution_approval_events
      (approval_request_id, automation_id, actor_id, event_type, reason)
    values (
      new.id,
      new.automation_id,
      case when new.status = 'expired' then null else new.decided_by end,
      new.status,
      new.decision_reason
    );
  end if;
  return new;
end;
$$;

revoke all on function public.record_execution_approval_event()
  from public, anon, authenticated, service_role;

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
      and current_setting('request.jwt.claim.role', true) = 'service_role'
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

create or replace function public.expire_execution_approval_requests(_batch_size integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  _expired_count integer := 0;
begin
  if _batch_size < 1 or _batch_size > 500 then
    raise exception 'Approval expiry batch size must be between 1 and 500';
  end if;

  with candidates as (
    select id
      from public.execution_approval_requests
     where status = 'pending'
       and expires_at <= now()
     order by expires_at asc, created_at asc
     for update skip locked
     limit _batch_size
  )
  update public.execution_approval_requests request
     set status = 'expired',
         decided_by = null,
         decided_at = now(),
         decision_reason = 'Approval expired before a reviewer decision.',
         updated_at = now()
    from candidates
   where request.id = candidates.id
     and request.status = 'pending'
     and request.expires_at <= now();

  get diagnostics _expired_count = row_count;
  return _expired_count;
end;
$$;

revoke all on function public.expire_execution_approval_requests(integer)
  from public, anon, authenticated;
grant execute on function public.expire_execution_approval_requests(integer)
  to service_role;

comment on function public.expire_execution_approval_requests(integer) is
  'Expires a bounded batch of overdue pending approvals and writes immutable expiry events; does not resume or retry workflows.';
