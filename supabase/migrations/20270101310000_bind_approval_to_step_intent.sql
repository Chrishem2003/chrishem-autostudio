-- Strengthen approval identity: the requested node must be the exact
-- in-flight step intent recorded for this run and cursor.
-- This remains a storage-integrity guard, not a pause/resume implementation.

create or replace function public.bind_execution_approval_checkpoint()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _checkpoint public.execution_step_checkpoints%rowtype;
  _step_log_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.workflow_digest is distinct from old.workflow_digest
      or new.checkpoint_version is distinct from old.checkpoint_version
      or new.node_id is distinct from old.node_id then
      raise exception 'Approval continuation binding is immutable';
    end if;
    return new;
  end if;

  if new.run_id is null then
    if new.workflow_digest is not null
      or new.checkpoint_version is not null
      or new.node_id is not null then
      raise exception 'An approval continuation binding requires an execution run';
    end if;
    return new;
  end if;

  if new.workflow_digest is null
    or new.workflow_digest !~ '^[a-f0-9]{64}$'
    or new.checkpoint_version is null
    or new.checkpoint_version < 1
    or new.node_id is null
    or length(new.node_id) < 1
    or length(new.node_id) > 128 then
    raise exception 'Execution approval requires a valid workflow and checkpoint binding';
  end if;

  select c.* into _checkpoint
    from public.execution_step_checkpoints c
    join public.run_logs r
      on r.id = c.run_id
     and r.execution_job_id = c.execution_job_id
     and r.automation_id = c.automation_id
   where c.run_id = new.run_id
     and c.execution_job_id = new.execution_job_id
     and c.automation_id = new.automation_id
     and r.status = 'running'
   for update of c;

  if not found
    or _checkpoint.workflow_digest <> new.workflow_digest
    or _checkpoint.checkpoint_version <> new.checkpoint_version
    or _checkpoint.next_step_index <> new.step_index then
    raise exception 'Approval request does not match the current durable workflow checkpoint';
  end if;

  -- A matching cursor alone is insufficient: prove that the exact node
  -- already has a persisted, in-flight intent in this execution run.
  select s.id into _step_log_id
    from public.run_step_logs s
   where s.run_id = new.run_id
     and s.step_index = new.step_index
     and s.node_id = new.node_id
     and s.status = 'running'
   for update;

  if _step_log_id is null then
    raise exception 'Approval node does not match a persisted in-flight step intent';
  end if;

  return new;
end;
$$;

comment on function public.bind_execution_approval_checkpoint() is
  'Binds execution approvals to the current durable workflow checkpoint and exact persisted in-flight step intent; does not resume execution.';
