-- Durable, lease-fenced step checkpoints. This is persistence infrastructure only:
-- it does not create an approval pause or enable workflow continuation.
alter table public.run_step_logs
  add column if not exists step_index integer,
  add column if not exists node_id text,
  add column if not exists duration_ms integer;

create unique index if not exists run_step_logs_run_step_index_unique
  on public.run_step_logs (run_id, step_index)
  where step_index is not null;

create table if not exists public.execution_step_checkpoints (
  run_id uuid primary key references public.run_logs(id) on delete cascade,
  execution_job_id uuid not null references public.execution_jobs(id) on delete cascade,
  automation_id uuid not null references public.automations(id) on delete cascade,
  workflow_digest text not null check (workflow_digest ~ '^[a-f0-9]{64}$'),
  next_step_index integer not null check (next_step_index >= 0 and next_step_index <= 100),
  prior_outputs jsonb not null default '{}'::jsonb
    check (jsonb_typeof(prior_outputs) = 'object' and octet_length(prior_outputs::text) <= 65536),
  checkpoint_version bigint not null default 1 check (checkpoint_version > 0),
  updated_at timestamptz not null default now(),
  unique (execution_job_id)
);

alter table public.execution_step_checkpoints enable row level security;
revoke all on table public.execution_step_checkpoints from public, anon, authenticated;
grant all on table public.execution_step_checkpoints to service_role;

create or replace function public.persist_execution_step_checkpoint(
  _job_id uuid,
  _worker_token uuid,
  _run_id uuid,
  _step_log_id uuid,
  _step_index integer,
  _node_id text,
  _workflow_digest text,
  _prior_outputs jsonb,
  _step_output_snapshot jsonb,
  _duration_ms integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  _automation_id uuid;
  _existing public.execution_step_checkpoints%rowtype;
  _value jsonb;
  _field_value jsonb;
begin
  if _step_index < 0 or _step_index >= 100
    or _duration_ms < 0
    or _node_id is null or length(_node_id) < 1 or length(_node_id) > 128
    or _workflow_digest is null or _workflow_digest !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(_prior_outputs) <> 'object'
    or octet_length(_prior_outputs::text) > 65536
    or jsonb_typeof(_step_output_snapshot) <> 'object'
    or octet_length(_step_output_snapshot::text) > 16384 then
    raise exception 'Invalid execution checkpoint payload';
  end if;

  -- Only scalar, bounded values may cross the durable checkpoint boundary.
  for _value in select value from jsonb_each(_prior_outputs) loop
    if jsonb_typeof(_value) <> 'object' then
      raise exception 'Checkpoint step outputs must be objects';
    end if;
    for _field_value in select value from jsonb_each(_value) loop
      if jsonb_typeof(_field_value) not in ('string', 'number', 'boolean')
        or (_field_value #>> '{}') is null
        or length(_field_value #>> '{}') > 8000 then
        raise exception 'Checkpoint contains an unsafe output value';
      end if;
    end loop;
  end loop;

  select j.automation_id into _automation_id
    from public.execution_jobs j
   where j.id = _job_id
     and j.status = 'running'
     and j.worker_token = _worker_token
     and j.locked_until > now()
   for update;
  if _automation_id is null then
    return false;
  end if;

  if not exists (
    select 1 from public.run_logs r
     where r.id = _run_id
       and r.execution_job_id = _job_id
       and r.automation_id = _automation_id
       and r.status = 'running'
  ) then
    return false;
  end if;

  if not exists (
    select 1 from public.run_step_logs s
     where s.id = _step_log_id
       and s.run_id = _run_id
       and s.step_index = _step_index
       and s.node_id = _node_id
       and s.status = 'running'
  ) then
    return false;
  end if;

  select * into _existing
    from public.execution_step_checkpoints c
   where c.run_id = _run_id
   for update;

  if found then
    if _existing.execution_job_id <> _job_id
      or _existing.workflow_digest <> _workflow_digest
      or _existing.next_step_index <> _step_index then
      return false;
    end if;
  elsif _step_index <> 0 then
    -- A missing checkpoint can only begin at the first step. A resumed cursor
    -- must already have durable evidence from the preceding successful step.
    return false;
  end if;

  update public.run_step_logs
     set status = 'success',
         outcome_state = 'confirmed',
         duration_ms = _duration_ms,
         error_detail = null,
         output_snapshot = _step_output_snapshot
   where id = _step_log_id
     and run_id = _run_id
     and status = 'running';

  if not found then
    return false;
  end if;

  insert into public.execution_step_checkpoints (
    run_id, execution_job_id, automation_id, workflow_digest,
    next_step_index, prior_outputs, checkpoint_version, updated_at
  ) values (
    _run_id, _job_id, _automation_id, _workflow_digest,
    _step_index + 1, _prior_outputs, 1, now()
  )
  on conflict (run_id) do update
    set next_step_index = excluded.next_step_index,
        prior_outputs = excluded.prior_outputs,
        checkpoint_version = public.execution_step_checkpoints.checkpoint_version + 1,
        updated_at = now()
    where public.execution_step_checkpoints.execution_job_id = excluded.execution_job_id
      and public.execution_step_checkpoints.workflow_digest = excluded.workflow_digest
      and public.execution_step_checkpoints.next_step_index = _step_index;

  if not found then
    raise exception 'Checkpoint cursor changed concurrently';
  end if;
  return true;
end;
$$;

revoke all on function public.persist_execution_step_checkpoint(
  uuid, uuid, uuid, uuid, integer, text, text, jsonb, jsonb, integer
) from public, anon, authenticated;
grant execute on function public.persist_execution_step_checkpoint(
  uuid, uuid, uuid, uuid, integer, text, text, jsonb, jsonb, integer
) to service_role;

comment on table public.execution_step_checkpoints is
  'Lease-fenced, workflow-digest-bound successful step checkpoints. Not a user-facing resume switch.';
comment on function public.persist_execution_step_checkpoint(
  uuid, uuid, uuid, uuid, integer, text, text, jsonb, jsonb, integer
) is
  'Atomically records a successful step and advances its checkpoint while the exact queue worker lease remains active.';
