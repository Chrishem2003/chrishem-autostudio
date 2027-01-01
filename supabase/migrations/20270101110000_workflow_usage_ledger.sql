-- Append-only, tenant-scoped usage facts for live workflow runs.
-- This is metering data only: it does not deduct credits or charge a customer.
create table if not exists public.workflow_usage_events (
  run_id uuid primary key references public.run_logs(id) on delete cascade,
  execution_job_id uuid unique references public.execution_jobs(id) on delete set null,
  automation_id uuid not null references public.automations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  trigger_type text not null check (trigger_type in ('manual', 'scheduled', 'webhook')),
  run_status text not null check (run_status in ('success', 'failed')),
  steps_attempted integer not null default 0 check (steps_attempted >= 0),
  steps_succeeded integer not null default 0 check (steps_succeeded >= 0),
  steps_failed integer not null default 0 check (steps_failed >= 0),
  metered_units integer not null default 0 check (metered_units >= 0),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  created_at timestamptz not null default now(),
  constraint workflow_usage_step_counts_valid
    check (steps_succeeded + steps_failed <= steps_attempted),
  constraint workflow_usage_units_match_steps
    check (metered_units = steps_attempted)
);

create index if not exists workflow_usage_user_created_idx
  on public.workflow_usage_events (user_id, created_at desc);
create index if not exists workflow_usage_automation_created_idx
  on public.workflow_usage_events (automation_id, created_at desc);

alter table public.workflow_usage_events enable row level security;
revoke all on table public.workflow_usage_events from public, anon, authenticated;
grant select on table public.workflow_usage_events to authenticated;
grant all on table public.workflow_usage_events to service_role;

drop policy if exists workflow_usage_select_own on public.workflow_usage_events;
create policy workflow_usage_select_own
  on public.workflow_usage_events
  for select to authenticated
  using (user_id = auth.uid());

comment on table public.workflow_usage_events is
  'Append-only live workflow usage facts. Metered units equal attempted steps; this table never performs billing or credit deductions.';
comment on column public.workflow_usage_events.metered_units is
  'Usage-accounting units only. No price or credit conversion is implied.';
