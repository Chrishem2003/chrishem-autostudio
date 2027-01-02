-- Atomic, fail-closed authorization gate for a future approval continuation.
-- This migration deliberately does NOT queue or resume the job: the worker must
-- first consume a trusted continuation envelope and seed a new run checkpoint.

alter table public.execution_approval_requests
  add column if not exists resume_authorized_at timestamptz;

create or replace function public.authorize_execution_approval_resume(_approval_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  _approval public.execution_approval_requests%rowtype;
  _job public.execution_jobs%rowtype;
  _run public.run_logs%rowtype;
  _checkpoint public.execution_step_checkpoints%rowtype;
  _unsafe_receipt_count integer;
begin
  select a.* into _approval
    from public.execution_approval_requests a
   where a.id = _approval_request_id
   for update;
  if not found then return false; end if;

  if _approval.status <> 'approved'
    or _approval.decided_by is null
    or _approval.decided_by <> _approval.assigned_to
    or _approval.decided_at is null
    or _approval.expires_at <= _approval.decided_at
    or _approval.resume_authorized_at is not null
    or _approval.run_id is null
    or _approval.workflow_digest is null
    or _approval.checkpoint_version is null
    or _approval.node_id is null then
    return false;
  end if;

  select j.* into _job
    from public.execution_jobs j
   where j.id = _approval.execution_job_id
     and j.automation_id = _approval.automation_id
   for update;
  if not found or _job.status <> 'needs_review'
    or _job.worker_token is not null or _job.locked_until is not null then
    return false;
  end if;

  select r.* into _run
    from public.run_logs r
   where r.id = _approval.run_id
     and r.execution_job_id = _approval.execution_job_id
     and r.automation_id = _approval.automation_id
   for update;
  if not found or _run.status <> 'failed' then return false; end if;

  select c.* into _checkpoint
    from public.execution_step_checkpoints c
   where c.run_id = _approval.run_id
     and c.execution_job_id = _approval.execution_job_id
     and c.automation_id = _approval.automation_id
   for update;
  if not found
    or _checkpoint.workflow_digest <> _approval.workflow_digest
    or _checkpoint.checkpoint_version <> _approval.checkpoint_version
    or _checkpoint.next_step_index <> _approval.step_index then
    return false;
  end if;

  if not exists (
    select 1 from public.run_step_logs s
     where s.run_id = _approval.run_id
       and s.step_index = _approval.step_index
       and s.node_id = _approval.node_id
       and s.status = 'running'
  ) then return false; end if;

  select count(*) into _unsafe_receipt_count
    from public.execution_step_action_receipts r
   where r.execution_job_id = _approval.execution_job_id
     and r.workflow_digest = _approval.workflow_digest
     and (r.step_index >= _approval.step_index
       or r.state <> 'confirmed'
       or r.automation_id <> _approval.automation_id);
  if _unsafe_receipt_count > 0 then return false; end if;

  update public.execution_approval_requests
     set resume_authorized_at = now(),
         updated_at = now()
   where id = _approval_request_id
     and status = 'approved'
     and resume_authorized_at is null;

  return found;
end;
$$;

revoke all on function public.authorize_execution_approval_resume(uuid)
  from public, anon, authenticated;
grant execute on function public.authorize_execution_approval_resume(uuid)
  to service_role;

comment on column public.execution_approval_requests.resume_authorized_at is
  'Server-only one-time authorization marker. Does not itself enqueue or resume execution.';
comment on function public.authorize_execution_approval_resume(uuid) is
  'Atomically validates the approved reviewer, paused job, failed run, exact checkpoint and prior action receipts; authorizes once but deliberately does not queue the job.';
