-- Durable approval control-plane foundation.
-- This migration stores reviewer decisions and immutable evidence. It deliberately
-- does not resume a workflow: the executor must first gain a persisted step cursor
-- and replay-safe continuation before approvals can authorize downstream actions.

create table if not exists public.execution_approval_requests (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references public.automations(id) on delete cascade,
  execution_job_id uuid not null references public.execution_jobs(id) on delete cascade,
  run_id uuid references public.run_logs(id) on delete set null,
  workspace_id uuid,
  step_index integer not null check (step_index >= 0 and step_index <= 100),
  requested_by uuid not null references auth.users(id) on delete restrict,
  assigned_to uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'expired', 'cancelled')),
  title text not null check (length(title) between 1 and 160),
  summary text not null check (length(summary) between 1 and 2000),
  requested_action jsonb not null default '{}'::jsonb
    check (octet_length(requested_action::text) <= 16384),
  resume_cursor jsonb not null default '{}'::jsonb
    check (octet_length(resume_cursor::text) <= 65536),
  expires_at timestamptz not null,
  decision_reason text check (decision_reason is null or length(decision_reason) <= 2000),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (execution_job_id, step_index),
  check (
    (status = 'pending' and decided_by is null and decided_at is null)
    or (status <> 'pending' and decided_at is not null)
  )
);

create index if not exists execution_approval_inbox_idx
  on public.execution_approval_requests (assigned_to, created_at desc)
  where status = 'pending';
create index if not exists execution_approval_job_idx
  on public.execution_approval_requests (execution_job_id, step_index);

alter table public.execution_approval_requests enable row level security;
revoke all on table public.execution_approval_requests from public, anon, authenticated;
grant select on table public.execution_approval_requests to authenticated;
grant update (status, decision_reason) on table public.execution_approval_requests to authenticated;
grant all on table public.execution_approval_requests to service_role;

create policy "assigned reviewers and requesters can read approval requests"
  on public.execution_approval_requests
  for select to authenticated
  using (
    (select auth.uid()) = assigned_to
    or (select auth.uid()) = requested_by
  );

create policy "assigned reviewer can decide pending approval"
  on public.execution_approval_requests
  for update to authenticated
  using (
    (select auth.uid()) = assigned_to
    and status = 'pending'
    and expires_at > now()
  )
  with check (
    (select auth.uid()) = assigned_to
    and status in ('approved', 'rejected')
    and expires_at > now()
  );

create table if not exists public.execution_approval_events (
  id uuid primary key default gen_random_uuid(),
  approval_request_id uuid not null references public.execution_approval_requests(id) on delete restrict,
  automation_id uuid not null references public.automations(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null check (event_type in ('requested', 'approved', 'rejected', 'expired', 'cancelled')),
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists execution_approval_events_request_idx
  on public.execution_approval_events (approval_request_id, created_at);

alter table public.execution_approval_events enable row level security;
revoke all on table public.execution_approval_events from public, anon, authenticated;
grant select on table public.execution_approval_events to service_role;


create or replace function public.prevent_execution_approval_event_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'Approval event evidence is append-only';
end;
$$;

revoke all on function public.prevent_execution_approval_event_mutation() from public, anon, authenticated, service_role;

create trigger execution_approval_events_append_only
before update or delete on public.execution_approval_events
for each row execute function public.prevent_execution_approval_event_mutation();

create or replace function public.guard_execution_approval_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1
        from public.automations a
        join public.execution_jobs j
          on j.automation_id = a.id
       where a.id = new.automation_id
         and a.user_id = new.requested_by
         and a.user_id = new.assigned_to
         and j.id = new.execution_job_id
         and j.status = 'running'
         and (new.run_id is null or exists (
           select 1 from public.run_logs r
            where r.id = new.run_id
              and r.automation_id = a.id
              and r.execution_job_id = j.id
         ))
    ) then
      raise exception 'Approval request must belong to the automation owner and active job';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.status <> 'pending' then
      raise exception 'Approval request is already decided';
    end if;
    if new.id <> old.id
      or new.automation_id <> old.automation_id
      or new.execution_job_id <> old.execution_job_id
      or new.run_id is distinct from old.run_id
      or new.workspace_id is distinct from old.workspace_id
      or new.step_index <> old.step_index
      or new.requested_by <> old.requested_by
      or new.assigned_to <> old.assigned_to
      or new.title <> old.title
      or new.summary <> old.summary
      or new.requested_action <> old.requested_action
      or new.resume_cursor <> old.resume_cursor
      or new.expires_at <> old.expires_at
      or new.created_at <> old.created_at then
      raise exception 'Approval request details are immutable';
    end if;
    if new.status not in ('approved', 'rejected') then
      raise exception 'Reviewer may only approve or reject a pending request';
    end if;
    if auth.uid() is null or auth.uid() <> old.assigned_to then
      raise exception 'Only the assigned reviewer may decide this request';
    end if;
    if old.expires_at <= now() then
      raise exception 'Approval request has expired';
    end if;
    new.decided_by := auth.uid();
    new.decided_at := now();
    new.updated_at := now();
    if new.status = 'rejected' and coalesce(length(trim(new.decision_reason)), 0) = 0 then
      raise exception 'A rejection reason is required';
    end if;
    if new.status = 'approved' then
      new.decision_reason := nullif(trim(new.decision_reason), '');
    end if;
    return new;
  end if;

  raise exception 'Unsupported approval operation';
end;
$$;

revoke all on function public.guard_execution_approval_decision() from public, anon, authenticated, service_role;

create trigger execution_approval_decision_guard
before insert or update on public.execution_approval_requests
for each row execute function public.guard_execution_approval_decision();

create or replace function public.record_execution_approval_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.execution_approval_events
      (approval_request_id, automation_id, actor_id, event_type)
    values (new.id, new.automation_id, new.requested_by, 'requested');
    return new;
  end if;

  if old.status = 'pending' and new.status in ('approved', 'rejected') then
    insert into public.execution_approval_events
      (approval_request_id, automation_id, actor_id, event_type, reason)
    values (
      new.id,
      new.automation_id,
      new.decided_by,
      new.status,
      new.decision_reason
    );
  end if;
  return new;
end;
$$;

revoke all on function public.record_execution_approval_event() from public, anon, authenticated, service_role;

create trigger execution_approval_request_event
after insert or update of status on public.execution_approval_requests
for each row execute function public.record_execution_approval_event();

comment on table public.execution_approval_requests is
  'Durable human-review checkpoint records. Decisions are immutable and do not themselves resume execution.';
comment on column public.execution_approval_requests.resume_cursor is
  'Bounded, server-authored continuation checkpoint. Never trust a browser-supplied cursor when resuming.';
comment on table public.execution_approval_events is
  'Append-only evidence for approval request creation and reviewer decisions.';
