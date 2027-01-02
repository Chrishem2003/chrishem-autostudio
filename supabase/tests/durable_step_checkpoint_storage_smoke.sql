\set ON_ERROR_STOP on
insert into auth.users (id)
values ('00000000-0000-4000-8000-000000000011')
on conflict do nothing;

insert into public.automations (id, user_id, status)
values ('10000000-0000-4000-8000-000000000011',
        '00000000-0000-4000-8000-000000000011', 'live');

insert into public.execution_jobs (
  id, automation_id, requested_by, trigger_type, idempotency_key,
  payload, status, attempts, max_attempts, worker_token, locked_until
) values (
  '20000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000011',
  'manual', 'checkpoint-test-job', '{}'::jsonb, 'running', 1, 3,
  '50000000-0000-4000-8000-000000000011', now() + interval '5 minutes'
);

insert into public.run_logs (id, automation_id, execution_job_id, status)
values (
  '30000000-0000-4000-8000-000000000011',
  '10000000-0000-4000-8000-000000000011',
  '20000000-0000-4000-8000-000000000011',
  'running'
);

insert into public.run_step_logs (id, run_id, step_index, node_id, status, outcome_state)
values (
  '40000000-0000-4000-8000-000000000011',
  '30000000-0000-4000-8000-000000000011',
  0, 'step-one', 'running', 'uncertain'
);

set role service_role;
do $$
declare
  _saved boolean;
begin
  _saved := public.persist_execution_step_checkpoint(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    '40000000-0000-4000-8000-000000000011',
    0, 'step-one', repeat('a', 64),
    '{"step-one":{"accepted":true,"providerMessageId":"msg_123"}}'::jsonb,
    '{"detail":"Sent","outcomeState":"confirmed","outputs":{"accepted":true}}'::jsonb,
    125
  );
  if not _saved then raise exception 'Valid lease-fenced checkpoint was rejected'; end if;
end $$;
reset role;

do $$
begin
  if not exists (
    select 1 from public.execution_step_checkpoints
     where run_id = '30000000-0000-4000-8000-000000000011'
       and next_step_index = 1
       and checkpoint_version = 1
       and workflow_digest = repeat('a', 64)
       and prior_outputs #>> '{step-one,accepted}' = 'true'
  ) then
    raise exception 'Checkpoint cursor or allowlisted outputs were not persisted';
  end if;
  if not exists (
    select 1 from public.run_step_logs
     where id = '40000000-0000-4000-8000-000000000011'
       and status = 'success' and outcome_state = 'confirmed'
       and duration_ms = 125
  ) then
    raise exception 'Step outcome was not atomically finalized with checkpoint';
  end if;
end $$;

-- A stale worker token cannot write a checkpoint or advance the cursor.
insert into public.run_step_logs (id, run_id, step_index, node_id, status, outcome_state)
values (
  '40000000-0000-4000-8000-000000000012',
  '30000000-0000-4000-8000-000000000011',
  1, 'step-two', 'running', 'uncertain'
);
set role service_role;
do $$
declare
  _saved boolean;
begin
  _saved := public.persist_execution_step_checkpoint(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000099',
    '30000000-0000-4000-8000-000000000011',
    '40000000-0000-4000-8000-000000000012',
    1, 'step-two', repeat('a', 64),
    '{"step-one":{"accepted":true},"step-two":{"accepted":true}}'::jsonb,
    '{"detail":"Done","outcomeState":"confirmed"}'::jsonb,
    80
  );
  if _saved then raise exception 'Stale worker token unexpectedly advanced checkpoint'; end if;
end $$;
reset role;

do $$
begin
  if (select next_step_index from public.execution_step_checkpoints
      where run_id = '30000000-0000-4000-8000-000000000011') <> 1 then
    raise exception 'Stale worker changed the durable cursor';
  end if;
  if (select status from public.run_step_logs
      where id = '40000000-0000-4000-8000-000000000012') <> 'running' then
    raise exception 'Stale worker finalized a step outcome';
  end if;
  if has_table_privilege('authenticated', 'public.execution_step_checkpoints', 'select') then
    raise exception 'Authenticated users must not read internal execution checkpoints';
  end if;
end $$;

-- A second durable job for the same automation receives an independent checkpoint.
-- run_logs intentionally has one audit run per queue job; retries of that job
-- reconcile against the same run rather than creating an ambiguous second run.
insert into public.execution_jobs (
  id, automation_id, requested_by, trigger_type, idempotency_key,
  payload, status, attempts, max_attempts, worker_token, locked_until
) values (
  '20000000-0000-4000-8000-000000000012',
  '10000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000011',
  'manual', 'checkpoint-test-job-2', '{}'::jsonb, 'running', 1, 3,
  '50000000-0000-4000-8000-000000000012', now() + interval '5 minutes'
);
insert into public.run_logs (id, automation_id, execution_job_id, status)
values (
  '30000000-0000-4000-8000-000000000012',
  '10000000-0000-4000-8000-000000000011',
  '20000000-0000-4000-8000-000000000012',
  'running'
);
insert into public.run_step_logs (id, run_id, step_index, node_id, status, outcome_state)
values (
  '40000000-0000-4000-8000-000000000013',
  '30000000-0000-4000-8000-000000000012',
  0, 'step-one', 'running', 'uncertain'
);
set role service_role;
do $$
declare
  _saved boolean;
begin
  _saved := public.persist_execution_step_checkpoint(
    '20000000-0000-4000-8000-000000000012',
    '50000000-0000-4000-8000-000000000012',
    '30000000-0000-4000-8000-000000000012',
    '40000000-0000-4000-8000-000000000013',
    0, 'step-one', repeat('b', 64),
    '{"step-one":{"accepted":true}}'::jsonb,
    '{"detail":"Confirmed on independent job","outcomeState":"confirmed"}'::jsonb,
    90
  );
  if not _saved then raise exception 'Independent job checkpoint was rejected'; end if;
end $$;
reset role;

do $$
begin
  if (select count(*) from public.execution_step_checkpoints
      where automation_id = '10000000-0000-4000-8000-000000000011') <> 2
    or (select count(distinct execution_job_id) from public.execution_step_checkpoints
      where automation_id = '10000000-0000-4000-8000-000000000011') <> 2 then
    raise exception 'Expected independent checkpoints for both durable jobs';
  end if;
end $$;
