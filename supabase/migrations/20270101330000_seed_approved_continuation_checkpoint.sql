-- Create a new-run checkpoint from an explicitly authorized approval.
-- This is a server-only seed primitive. It does not claim or enqueue jobs.

alter table public.execution_approval_requests
  add column if not exists resume_consumed_at timestamptz;

create or replace function public.seed_execution_approval_continuation(
  _approval_request_id uuid,
  _job_id uuid,
  _worker_token uuid,
  _new_run_id uuid
)
returns table (next_step_index integer, prior_outputs jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  _approval public.execution_approval_requests%rowtype;
  _job public.execution_jobs%rowtype;
  _old_run public.run_logs%rowtype;
  _new_run public.run_logs%rowtype;
  _checkpoint public.execution_step_checkpoints%rowtype;
  _unsafe_receipt_count integer;
  _intent_id uuid;
begin
  select a.* into _approval
    from public.execution_approval_requests a
   where a.id = _approval_request_id
     and a.execution_job_id = _job_id
   for update;
  if not found
    or _approval.status <> 'approved'
    or _approval.resume_authorized_at is null
    or _approval.resume_consumed_at is not null
    or _approval.run_id is null
    or _approval.workflow_digest is null
    or _approval.node_id is null then
    return;
  end if;

  select j.* into _job
    from public.execution_jobs j
   where j.id = _job_id
     and j.automation_id = _approval.automation_id
     and j.status = 'running'
     and j.worker_token = _worker_token
     and j.locked_until > now()
   for update;
  if not found then return; end if;

  select r.* into _old_run
    from public.run_logs r
   where r.id = _approval.run_id
     and r.execution_job_id = _job_id
     and r.automation_id = _approval.automation_id
     and r.status = 'failed'
   for update;
  if not found then return; end if;

  select c.* into _checkpoint
    from public.execution_step_checkpoints c
   where c.run_id = _approval.run_id
     and c.execution_job_id = _job_id
     and c.automation_id = _approval.automation_id
   for update;
  if not found
    or _checkpoint.workflow_digest <> _approval.workflow_digest
    or _checkpoint.checkpoint_version <> _approval.checkpoint_version
    or _checkpoint.next_step_index <> _approval.step_index then
    return;
  end if;

  select s.id into _intent_id
    from public.run_step_logs s
   where s.run_id = _approval.run_id
     and s.step_index = _approval.step_index
     and s.node_id = _approval.node_id
     and s.status = 'running'
   for update;
  if _intent_id is null then return; end if;

  select r.* into _new_run
    from public.run_logs r
   where r.id = _new_run_id
     and r.execution_job_id = _job_id
     and r.automation_id = _approval.automation_id
     and r.status = 'running'
   for update;
  if not found or _new_run.id = _approval.run_id then return; end if;

  select count(*) into _unsafe_receipt_count
    from public.execution_step_action_receipts r
   where r.execution_job_id = _job_id
     and r.workflow_digest = _approval.workflow_digest
     and (r.step_index >= _approval.step_index
       or r.state <> 'confirmed'
       or r.automation_id <> _approval.automation_id);
  if _unsafe_receipt_count > 0 then return; end if;

  -- Mark the human-gated node complete in the original attempt's audit trail.
  update public.run_step_logs
     set status = 'success',
         outcome_state = 'confirmed',
         error_detail = null,
         output_snapshot = jsonb_build_object(
           'approvalRequestId', _approval.id,
           'decision', 'approved',
           'approvedBy', _approval.decided_by,
           'approvedAt', _approval.decided_at
         )
   where id = _intent_id
     and status = 'running';
  if not found then return; end if;

  -- The approval node itself is skipped in the new attempt. Its prior outputs
  -- are restored, and execution begins strictly after that node.
  insert into public.execution_step_checkpoints (
    run_id, execution_job_id, automation_id, workflow_digest,
    next_step_index, prior_outputs, checkpoint_version, updated_at
  ) values (
    _new_run_id, _job_id, _approval.automation_id, _approval.workflow_digest,
    _approval.step_index + 1, _checkpoint.prior_outputs, 1, now()
  );

  update public.execution_approval_requests
     set resume_consumed_at = now(),
         updated_at = now()
   where id = _approval_request_id
     and resume_authorized_at is not null
     and resume_consumed_at is null;
  if not found then
    raise exception 'Approval continuation was consumed concurrently';
  end if;

  return query select _approval.step_index + 1, _checkpoint.prior_outputs;
end;
$$;

revoke all on function public.seed_execution_approval_continuation(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.seed_execution_approval_continuation(uuid, uuid, uuid, uuid)
  to service_role;

comment on column public.execution_approval_requests.resume_consumed_at is
  'One-time marker preventing the same approval from seeding more than one continuation attempt.';
comment on function public.seed_execution_approval_continuation(uuid, uuid, uuid, uuid) is
  'Seeds a new run from the exact authorized approval checkpoint under the current worker lease; skips the approved node and refuses unsafe action histories.';
