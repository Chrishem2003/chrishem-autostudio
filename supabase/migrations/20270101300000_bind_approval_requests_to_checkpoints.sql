-- Bind every execution-backed approval to the exact durable continuation point.
-- This is a storage-integrity prerequisite only: it does not pause or resume jobs.
alter table public.execution_approval_requests
  add column if not exists workflow_digest text,
  add column if not exists checkpoint_version bigint,
  add column if not exists node_id text;

create or replace function public.bind_execution_approval_checkpoint()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _checkpoint public.execution_step_checkpoints%rowtype;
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

  return new;
end;
$$;

revoke all on function public.bind_execution_approval_checkpoint() from public, anon, authenticated, service_role;
drop trigger if exists execution_approval_checkpoint_binding on public.execution_approval_requests;
create trigger execution_approval_checkpoint_binding
before insert or update on public.execution_approval_requests
for each row execute function public.bind_execution_approval_checkpoint();

comment on column public.execution_approval_requests.workflow_digest is
  'SHA-256 digest of the exact validated workflow plan at the approval checkpoint.';
comment on column public.execution_approval_requests.checkpoint_version is
  'Monotonic checkpoint version that prevents stale approval decisions from authorizing a later cursor.';
comment on column public.execution_approval_requests.node_id is
  'Exact approval node identity in the validated workflow plan.';
