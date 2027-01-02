-- Walks one flow (step, approval, step) through the same database calls the worker
-- makes: pause, owner approves, resume, finish. Needs every migration applied.
-- Runs in a transaction and rolls back.
begin;
insert into auth.users (id, email) values ('aaaaaaaa-0000-0000-0000-000000000001', 'owner@example.test');
insert into public.automations (id, user_id, name, flow_json, status)
  values ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'e2e', '{}'::jsonb, 'live');

do $$
declare
  _user constant uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  _auto constant uuid := 'bbbbbbbb-0000-0000-0000-000000000001';
  _digest constant text := repeat('a', 64);
  _job public.execution_jobs%rowtype;
  _run uuid; _run2 uuid; _step uuid; _approval uuid; _next integer; _status text;
begin
  perform public.enqueue_execution_job(_auto, 'manual', 'e2e-1', '{}'::jsonb, _user, 3, now());
  select * into _job from public.claim_execution_job(300);
  insert into public.run_logs (automation_id, execution_job_id, trigger_type, is_dry_run, status)
    values (_auto, _job.id, 'manual', false, 'running') returning id into _run;

  insert into public.run_step_logs (run_id, step_index, node_id, node_label, status, outcome_state)
    values (_run, 0, 'n0', 'start', 'running', 'uncertain') returning id into _step;
  if not public.persist_execution_step_checkpoint(_job.id, _job.worker_token, _run, _step, 0, 'n0', _digest,
       '{}'::jsonb, '{}'::jsonb, 1) then raise exception 'first checkpoint refused'; end if;

  insert into public.run_step_logs (run_id, step_index, node_id, node_label, status, outcome_state)
    values (_run, 1, 'gate', 'approval', 'running', 'uncertain');
  insert into public.execution_approval_requests (automation_id, execution_job_id, run_id, step_index,
      requested_by, assigned_to, title, summary, workflow_digest, checkpoint_version, node_id, expires_at)
    values (_auto, _job.id, _run, 1, _user, _user, 't', 's', _digest, 1, 'gate', now() + interval '1 day')
    returning id into _approval;

  -- The worker ends a paused attempt like this.
  update public.run_logs set status = 'failed', finished_at = now() where id = _run;
  if not public.finish_execution_job(_job.id, _job.worker_token, 'needs_review', 'paused', null)
    then raise exception 'pause could not be finished'; end if;
  select status into _status from public.run_step_logs where run_id = _run and step_index = 1;
  if _status <> 'running' then raise exception 'BUG pausing marked the approval step %', _status; end if;

  perform set_config('test.uid', _user::text, true);
  update public.execution_approval_requests set status = 'approved' where id = _approval;
  if not public.authorize_execution_approval_resume(_approval)
    then raise exception 'BUG an approved pause was not authorised to resume'; end if;

  if not public.requeue_approved_execution_job(_approval) then raise exception 'job was not requeued'; end if;
  select * into _job from public.claim_execution_job(300);
  if _job.id is null then raise exception 'requeued job could not be claimed'; end if;
  insert into public.run_logs (automation_id, execution_job_id, trigger_type, is_dry_run, status)
    values (_auto, _job.id, 'manual', false, 'running') returning id into _run2;
  select next_step_index into _next
    from public.seed_execution_approval_continuation(_approval, _job.id, _job.worker_token, _run2);
  if _next is distinct from 2 then raise exception 'continuation did not start after the approval: %', _next; end if;

  insert into public.run_step_logs (run_id, step_index, node_id, node_label, status, outcome_state)
    values (_run2, 2, 'n2', 'after', 'running', 'uncertain') returning id into _step;
  if not public.persist_execution_step_checkpoint(_job.id, _job.worker_token, _run2, _step, 2, 'n2', _digest,
       '{}'::jsonb, '{}'::jsonb, 1) then raise exception 'step after approval could not be checkpointed'; end if;
  update public.run_logs set status = 'success', finished_at = now() where id = _run2;
  if not public.finish_execution_job(_job.id, _job.worker_token, 'succeeded', null, null)
    then raise exception 'resumed job could not finish'; end if;
  if public.requeue_approved_execution_job(_approval) then raise exception 'one approval resumed twice'; end if;
  raise notice 'PASS approval resume end to end';
end $$;

do $$
declare
  _user constant uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  _auto constant uuid := 'bbbbbbbb-0000-0000-0000-000000000001';
begin
  update public.automation_billing_accounts
     set period_started_at = now() - interval '3 months', period_ends_at = now() - interval '2 months'
   where user_id = _user;
  if not public.claim_automation_execution_entitlement(_user, _auto, gen_random_uuid())
    then raise exception 'BUG a free account was refused after its first month'; end if;
  update public.automation_billing_accounts
     set plan_code = 'pro', period_started_at = now() - interval '3 months', period_ends_at = now() - interval '2 months'
   where user_id = _user;
  if public.claim_automation_execution_entitlement(_user, _auto, gen_random_uuid())
    then raise exception 'BUG a lapsed paid account was allowed to run'; end if;
  raise notice 'PASS account periods';
end $$;
rollback;
