-- A durable queue job can have multiple manual-review/reconciled attempts,
-- each represented by a distinct run. Keep one checkpoint per run, not per job.
alter table public.execution_step_checkpoints
  drop constraint if exists execution_step_checkpoints_execution_job_id_key;

create index if not exists execution_step_checkpoints_job_idx
  on public.execution_step_checkpoints (execution_job_id, updated_at desc);
