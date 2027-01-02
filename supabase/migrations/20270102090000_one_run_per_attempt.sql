-- A queued job that is safely retried records a new run for each attempt, so the
-- job id cannot be unique in run_logs. With the unique index, every retry failed.
drop index if exists public.run_logs_execution_job_id_unique;
create index if not exists run_logs_execution_job_id_idx
  on public.run_logs (execution_job_id)
  where execution_job_id is not null;
