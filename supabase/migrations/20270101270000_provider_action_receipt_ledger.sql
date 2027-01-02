-- Durable cross-attempt action receipts.
-- This is a persistence and fencing primitive only. Until the worker calls
-- claim_execution_step_action before every external effect and finalizes its
-- receipt afterward, it must not be treated as a replay-safe execution feature.

create table if not exists public.execution_step_action_receipts (
  id uuid primary key default gen_random_uuid(),
  execution_job_id uuid not null references public.execution_jobs(id) on delete cascade,
  automation_id uuid not null references public.automations(id) on delete cascade,
  run_id uuid not null references public.run_logs(id) on delete cascade,
  workflow_digest text not null check (workflow_digest ~ '^[a-f0-9]{64}$'),
  step_index integer not null check (step_index >= 0 and step_index < 100),
  node_id text not null check (length(node_id) between 1 and 128),
  action_digest text not null check (action_digest ~ '^[a-f0-9]{64}$'),
  idempotency_key text not null unique check (length(idempotency_key) between 1 and 200),
  provider_key text not null check (length(provider_key) between 1 and 100),
  state text not null default 'claimed'
    check (state in ('claimed', 'confirmed', 'uncertain', 'not_attempted')),
  worker_token uuid not null,
  provider_receipt jsonb not null default '{}'::jsonb
    check (jsonb_typeof(provider_receipt) = 'object' and octet_length(provider_receipt::text) <= 8192),
  claimed_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (execution_job_id, workflow_digest, step_index),
  check ((state = 'claimed' and completed_at is null) or (state <> 'claimed' and completed_at is not null))
);

create index if not exists execution_step_action_receipts_run_idx
  on public.execution_step_action_receipts (run_id, step_index);
create index if not exists execution_step_action_receipts_state_idx
  on public.execution_step_action_receipts (state, updated_at)
  where state in ('claimed', 'uncertain');

alter table public.execution_step_action_receipts enable row level security;
revoke all on table public.execution_step_action_receipts from public, anon, authenticated;
grant all on table public.execution_step_action_receipts to service_role;

create or replace function public.claim_execution_step_action(
  _job_id uuid,
  _worker_token uuid,
  _run_id uuid,
  _step_index integer,
  _node_id text,
  _workflow_digest text,
  _action_digest text,
  _idempotency_key text,
  _provider_key text
)
returns table (disposition text, provider_receipt jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  _automation_id uuid;
  _existing public.execution_step_action_receipts%rowtype;
  _inserted_id uuid;
  _expected_key text;
begin
  if _step_index < 0 or _step_index >= 100
    or _node_id is null or length(_node_id) < 1 or length(_node_id) > 128
    or _workflow_digest is null or _workflow_digest !~ '^[a-f0-9]{64}$'
    or _action_digest is null or _action_digest !~ '^[a-f0-9]{64}$'
    or _provider_key is null or length(_provider_key) < 1 or length(_provider_key) > 100 then
    raise exception 'Invalid action receipt claim';
  end if;

  _expected_key := 'autostudio:v1:' || _job_id::text || ':' || _workflow_digest || ':' || _step_index::text;
  if _idempotency_key is distinct from _expected_key or length(_idempotency_key) > 200 then
    raise exception 'Action idempotency key does not match the durable execution identity';
  end if;

  select j.automation_id into _automation_id
    from public.execution_jobs j
   where j.id = _job_id
     and j.status = 'running'
     and j.worker_token = _worker_token
     and j.locked_until > now()
   for update;
  if _automation_id is null then
    return query select 'lease_lost'::text, '{}'::jsonb;
    return;
  end if;

  if not exists (
    select 1 from public.run_logs r
     where r.id = _run_id
       and r.execution_job_id = _job_id
       and r.automation_id = _automation_id
       and r.status = 'running'
  ) then
    return query select 'run_mismatch'::text, '{}'::jsonb;
    return;
  end if;

  insert into public.execution_step_action_receipts (
    execution_job_id, automation_id, run_id, workflow_digest, step_index,
    node_id, action_digest, idempotency_key, provider_key, state, worker_token
  ) values (
    _job_id, _automation_id, _run_id, _workflow_digest, _step_index,
    _node_id, _action_digest, _idempotency_key, _provider_key, 'claimed', _worker_token
  )
  on conflict (execution_job_id, workflow_digest, step_index) do nothing
  returning id into _inserted_id;

  if _inserted_id is not null then
    return query select 'claimed'::text, '{}'::jsonb;
    return;
  end if;

  select * into _existing
    from public.execution_step_action_receipts r
   where r.execution_job_id = _job_id
     and r.workflow_digest = _workflow_digest
     and r.step_index = _step_index
   for update;

  if not found
    or _existing.automation_id <> _automation_id
    or _existing.node_id <> _node_id
    or _existing.action_digest <> _action_digest
    or _existing.idempotency_key <> _idempotency_key
    or _existing.provider_key <> _provider_key then
    return query select 'conflict'::text, '{}'::jsonb;
    return;
  end if;

  if _existing.state = 'confirmed' then
    return query select 'confirmed'::text, _existing.provider_receipt;
    return;
  end if;

  if _existing.state in ('claimed', 'uncertain') then
    return query select 'manual_review'::text, '{}'::jsonb;
    return;
  end if;

  -- Only a prior attempt explicitly proven to have made no external change
  -- may be claimed again. A new run is recorded, preserving attempt history.
  update public.execution_step_action_receipts
     set run_id = _run_id,
         state = 'claimed',
         worker_token = _worker_token,
         provider_receipt = '{}'::jsonb,
         claimed_at = now(),
         completed_at = null,
         updated_at = now()
   where id = _existing.id
     and state = 'not_attempted';

  if not found then
    return query select 'manual_review'::text, '{}'::jsonb;
    return;
  end if;
  return query select 'claimed'::text, '{}'::jsonb;
end;
$$;

revoke all on function public.claim_execution_step_action(uuid, uuid, uuid, integer, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_execution_step_action(uuid, uuid, uuid, integer, text, text, text, text, text)
  to service_role;

create or replace function public.finalize_execution_step_action(
  _job_id uuid,
  _worker_token uuid,
  _run_id uuid,
  _workflow_digest text,
  _step_index integer,
  _action_digest text,
  _state text,
  _provider_receipt jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if _state not in ('confirmed', 'uncertain', 'not_attempted')
    or _workflow_digest is null or _workflow_digest !~ '^[a-f0-9]{64}$'
    or _action_digest is null or _action_digest !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(coalesce(_provider_receipt, '{}'::jsonb)) <> 'object'
    or octet_length(coalesce(_provider_receipt, '{}'::jsonb)::text) > 8192 then
    raise exception 'Invalid action receipt finalization';
  end if;

  if not exists (
    select 1 from public.execution_jobs j
     where j.id = _job_id
       and j.status = 'running'
       and j.worker_token = _worker_token
       and j.locked_until > now()
  ) then
    return false;
  end if;

  update public.execution_step_action_receipts
     set state = _state,
         provider_receipt = case when _state = 'confirmed' then coalesce(_provider_receipt, '{}'::jsonb) else '{}'::jsonb end,
         completed_at = now(),
         updated_at = now()
   where execution_job_id = _job_id
     and run_id = _run_id
     and workflow_digest = _workflow_digest
     and step_index = _step_index
     and action_digest = _action_digest
     and worker_token = _worker_token
     and state = 'claimed';

  return found;
end;
$$;

revoke all on function public.finalize_execution_step_action(uuid, uuid, uuid, text, integer, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.finalize_execution_step_action(uuid, uuid, uuid, text, integer, text, text, jsonb)
  to service_role;

comment on table public.execution_step_action_receipts is
  'Private cross-attempt action identity and outcome ledger. Claimed or uncertain actions require reconciliation; only confirmed receipts may be reused.';
comment on function public.claim_execution_step_action(uuid, uuid, uuid, integer, text, text, text, text, text) is
  'Claims one action per durable job/workflow/step; returns confirmed receipts without replay and blocks uncertain/in-flight actions for manual review.';
comment on function public.finalize_execution_step_action(uuid, uuid, uuid, text, integer, text, text, jsonb) is
  'Lease-fenced finalization of a claimed action as confirmed, uncertain, or explicitly not attempted.';
