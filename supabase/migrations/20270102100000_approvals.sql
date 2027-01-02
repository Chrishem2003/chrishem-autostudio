-- Human approval: a run pauses at an approval step, the owner decides, and the
-- same run continues without repeating finished steps.
alter type public.run_status add value if not exists 'waiting';

alter table public.execution_jobs drop constraint execution_jobs_status_check;
alter table public.execution_jobs add constraint execution_jobs_status_check
  check (status in ('queued', 'running', 'awaiting_approval', 'succeeded', 'failed', 'needs_review', 'dead_letter'));

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references public.automations(id) on delete cascade,
  job_id uuid not null references public.execution_jobs(id) on delete cascade,
  run_id uuid not null references public.run_logs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  node_id text not null,
  node_label text not null,
  note text,
  flow_digest text not null,
  -- Finished steps with their outputs and chosen branch.
  state jsonb not null check (octet_length(state::text) <= 262144),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired', 'cancelled')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  decided_at timestamptz,
  unique (job_id, node_id)
);
create index approvals_owner_idx on public.approvals (user_id, status, created_at desc);
create index approvals_automation_idx on public.approvals (automation_id);
create index approvals_run_idx on public.approvals (run_id);

alter table public.approvals enable row level security;
revoke all on table public.approvals from public, anon, authenticated;
grant select on table public.approvals to authenticated;
grant all on table public.approvals to service_role;
create policy approvals_owner_read on public.approvals for select to authenticated using (user_id = auth.uid());

-- Worker: record the pause, park the run and release the job in one step.
create function public.pause_for_approval(
  _job_id uuid, _worker_token uuid, _run_id uuid, _node_id text, _node_label text,
  _note text, _flow_digest text, _state jsonb
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  _automation public.automations;
  _id uuid;
begin
  perform 1 from public.execution_jobs
    where id = _job_id and status = 'running' and worker_token = _worker_token and locked_until > now()
    for update;
  if not found then return null; end if;

  select a.* into _automation from public.automations a
    join public.run_logs r on r.automation_id = a.id
    where r.id = _run_id and r.execution_job_id = _job_id and r.status::text = 'running';
  if not found then return null; end if;

  insert into public.approvals (automation_id, job_id, run_id, user_id, node_id, node_label, note, flow_digest, state)
    values (_automation.id, _job_id, _run_id, _automation.user_id, _node_id,
            left(_node_label, 160), left(_note, 500), _flow_digest, _state)
    returning id into _id;

  update public.run_logs set status = 'waiting' where id = _run_id;
  update public.execution_jobs
     set status = 'awaiting_approval', worker_token = null, locked_until = null, updated_at = now()
   where id = _job_id;
  return _id;
end;
$$;

-- Owner: approve or reject exactly once.
create function public.decide_approval(_approval_id uuid, _approve boolean)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  _approval public.approvals;
  _outcome text;
  _reason text;
begin
  select * into _approval from public.approvals
    where id = _approval_id and user_id = auth.uid() for update;
  if not found then raise exception 'Approval not found'; end if;
  if _approval.status <> 'pending' then raise exception 'This approval was already decided'; end if;
  if not exists (select 1 from public.automations where id = _approval.automation_id and user_id = auth.uid()) then
    raise exception 'Approval not found';
  end if;

  if _approval.expires_at <= now() then
    _outcome := 'expired';
    _reason := 'The approval request expired. Later steps did not run.';
  elsif _approve then
    if not exists (select 1 from public.automations where id = _approval.automation_id and status::text = 'live') then
      raise exception 'Turn the flow back on before approving';
    end if;
    _outcome := 'approved';
  else
    _outcome := 'rejected';
    _reason := 'You rejected this run. Later steps did not run.';
  end if;

  update public.approvals set status = _outcome, decided_at = now() where id = _approval.id;

  if _outcome = 'approved' then
    update public.execution_jobs
       set status = 'queued', attempts = 0, available_at = now(), finished_at = null, last_error = null, updated_at = now()
     where id = _approval.job_id and status = 'awaiting_approval';
    if not found then raise exception 'This run is no longer waiting'; end if;
  else
    update public.execution_jobs
       set status = 'failed', finished_at = now(), last_error = _reason, updated_at = now()
     where id = _approval.job_id and status = 'awaiting_approval';
  end if;
  return _outcome;
end;
$$;

-- A job that ends without resuming must not leave its run "waiting" for ever.
create function public.close_waiting_run()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.run_logs
     set status = 'failed', finished_at = now(),
         error_summary = left(coalesce(new.last_error, 'The run stopped before it could continue.'), 500)
   where execution_job_id = new.id and status::text = 'waiting';
  return new;
end;
$$;
create trigger execution_job_close_waiting_run
  after update of status on public.execution_jobs
  for each row when (new.status in ('failed', 'dead_letter', 'needs_review'))
  execute function public.close_waiting_run();

revoke all on function public.pause_for_approval(uuid, uuid, uuid, text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.decide_approval(uuid, boolean) from public, anon;
revoke all on function public.close_waiting_run() from public, anon, authenticated;
grant execute on function public.pause_for_approval(uuid, uuid, uuid, text, text, text, text, jsonb) to service_role;
grant execute on function public.decide_approval(uuid, boolean) to authenticated;
