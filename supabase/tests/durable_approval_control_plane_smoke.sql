\set ON_ERROR_STOP on
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002')
on conflict do nothing;

insert into public.automations (id, user_id, status)
values ('10000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000001', 'live');

insert into public.execution_jobs (
  id, automation_id, requested_by, trigger_type, idempotency_key,
  payload, status, attempts, max_attempts, worker_token, locked_until
) values (
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000001',
  'manual', 'approval-test-job', '{}'::jsonb, 'running', 1, 3,
  gen_random_uuid(), now() + interval '5 minutes'
);

insert into public.run_logs (id, automation_id, execution_job_id, status)
values (
  '30000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'running'
);

insert into public.execution_step_checkpoints (
  run_id, execution_job_id, automation_id, workflow_digest,
  next_step_index, prior_outputs, checkpoint_version
) values (
  '30000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  repeat('c', 64), 2, '{}'::jsonb, 7
);

-- The approval node must already have a persisted in-flight intent at this cursor.
insert into public.run_step_logs (
  id, run_id, step_index, node_id, status, outcome_state
) values (
  '50000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  2, 'approval-payment', 'running', 'uncertain'
);

insert into public.execution_approval_requests (
  id, automation_id, execution_job_id, run_id, step_index,
  requested_by, assigned_to, title, summary, requested_action,
  resume_cursor, expires_at, workflow_digest, checkpoint_version, node_id
) values (
  '40000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  2,
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000001',
  'Review outgoing payment',
  'Confirm amount and recipient before sending.',
  '{"amount":"25.00","currency":"USD"}'::jsonb,
  '{"workflowRevision":"rev-1","nextStepIndex":2}'::jsonb,
  now() + interval '1 hour',
  repeat('c', 64), 7, 'approval-payment'
);

-- A caller cannot bind an approval to a different node at the same cursor.
do $$
begin
  begin
    insert into public.execution_approval_requests (
      id, automation_id, execution_job_id, run_id, step_index,
      requested_by, assigned_to, title, summary, expires_at,
      workflow_digest, checkpoint_version, node_id
    ) values (
      '40000000-0000-4000-8000-000000000008',
      '10000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000001',
      2,
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000001',
      'Forged node approval',
      'This request names a node that has no matching persisted intent.',
      now() + interval '1 hour',
      repeat('c', 64), 7, 'approval-forged'
    );
    raise exception 'Approval with a forged node identity unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm = 'Approval with a forged node identity unexpectedly succeeded' then raise; end if;
    if sqlerrm <> 'Approval node does not match a persisted in-flight step intent' then raise; end if;
  end;
end $$;

-- A stale cursor or changed workflow digest cannot create an executable approval.
do $$
begin
  begin
    insert into public.execution_approval_requests (
      id, automation_id, execution_job_id, run_id, step_index,
      requested_by, assigned_to, title, summary, expires_at,
      workflow_digest, checkpoint_version, node_id
    ) values (
      '40000000-0000-4000-8000-000000000009',
      '10000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000001',
      '30000000-0000-4000-8000-000000000001',
      3,
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000001',
      'Stale approval',
      'This request must not bind to a different cursor.',
      now() + interval '1 hour',
      repeat('c', 64), 7, 'approval-stale'
    );
    raise exception 'Stale approval checkpoint unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm = 'Stale approval checkpoint unexpectedly succeeded' then raise; end if;
    if sqlerrm <> 'Approval request does not match the current durable workflow checkpoint' then raise; end if;
  end;
end $$;

do $$$
begin
  if (select count(*) from public.execution_approval_events
      where approval_request_id = '40000000-0000-4000-8000-000000000001'
        and event_type = 'requested') <> 1 then
    raise exception 'Approval request event was not recorded exactly once';
  end if;
  if has_table_privilege('authenticated', 'public.execution_approval_events', 'select') then
    raise exception 'Authenticated role must not read the private approval event ledger';
  end if;
  if has_table_privilege('service_role', 'public.execution_approval_events', 'update') then
    raise exception 'Service role must not mutate approval event evidence';
  end if;
  begin
    update public.execution_approval_events
       set reason = 'tampered'
     where approval_request_id = '40000000-0000-4000-8000-000000000001';
    raise exception 'Approval event mutation unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm = 'Approval event mutation unexpectedly succeeded' then raise; end if;
    if sqlerrm <> 'Approval event evidence is append-only' then raise; end if;
  end;
end $$;

-- A different signed-in user cannot read or decide this request.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', false);
do $$$
begin
  if (select count(*) from public.execution_approval_requests
      where id = '40000000-0000-4000-8000-000000000001') <> 0 then
    raise exception 'Unassigned user could read an approval request';
  end if;
end $$;
reset role;

-- Assigned reviewer can approve once; the database stamps actor and time.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', false);
update public.execution_approval_requests
   set status = 'approved', decision_reason = 'Verified against source record.'
 where id = '40000000-0000-4000-8000-000000000001';
reset role;

do $$$
begin
  if not exists (
    select 1 from public.execution_approval_requests
     where id = '40000000-0000-4000-8000-000000000001'
       and status = 'approved'
       and decided_by = '00000000-0000-4000-8000-000000000001'
       and decided_at is not null
  ) then
    raise exception 'Approval decision was not persisted with reviewer evidence';
  end if;
  if (select count(*) from public.execution_approval_events
      where approval_request_id = '40000000-0000-4000-8000-000000000001'
        and event_type = 'approved') <> 1 then
    raise exception 'Approval decision event was not recorded exactly once';
  end if;
end $$;

-- A second decision cannot change the already-final decision. RLS filters the
-- row out and the persisted status remains approved.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', false);
update public.execution_approval_requests
   set status = 'rejected', decision_reason = 'Second decision'
 where id = '40000000-0000-4000-8000-000000000001';
reset role;

do $$$
begin
  if (select status from public.execution_approval_requests
      where id = '40000000-0000-4000-8000-000000000001') <> 'approved' then
    raise exception 'A second decision changed a final approval';
  end if;
  if (select count(*) from public.execution_approval_events
      where approval_request_id = '40000000-0000-4000-8000-000000000001') <> 2 then
    raise exception 'A second decision unexpectedly created another audit event';
  end if;
end $$;

-- Rejection without a reason is refused.
insert into public.execution_approval_requests (
  id, automation_id, execution_job_id, step_index, requested_by, assigned_to,
  title, summary, expires_at
) values (
  '40000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  3, '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000001',
  'Review access change', 'Review requested access change.', now() + interval '1 hour'
);
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', false);
do $$$
begin
  begin
    update public.execution_approval_requests
       set status = 'rejected', decision_reason = '   '
     where id = '40000000-0000-4000-8000-000000000002';
    raise exception 'A reasonless rejection unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm = 'A reasonless rejection unexpectedly succeeded' then raise; end if;
  end;
end $$;
reset role;


-- Expired approvals are closed by a bounded service lifecycle and leave evidence.
insert into public.execution_approval_requests (
  id, automation_id, execution_job_id, step_index, requested_by, assigned_to,
  title, summary, expires_at
) values (
  '40000000-0000-4000-8000-000000000003',
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  4, '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000001',
  'Review expired request', 'This approval should expire without a decision.',
  now() - interval '5 minutes'
);

do $$$
declare
  _expired integer;
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  _expired := public.expire_execution_approval_requests(10);
  if _expired <> 1 then
    raise exception 'Expiry worker should expire exactly one overdue approval, got %', _expired;
  end if;
  if not exists (
    select 1 from public.execution_approval_requests
     where id = '40000000-0000-4000-8000-000000000003'
       and status = 'expired'
       and decided_by is null
       and decided_at is not null
  ) then
    raise exception 'Expired approval did not persist a terminal expiry state';
  end if;
  if (select count(*) from public.execution_approval_events
      where approval_request_id = '40000000-0000-4000-8000-000000000003'
        and event_type = 'expired') <> 1 then
    raise exception 'Approval expiry event was not recorded exactly once';
  end if;
  if public.expire_execution_approval_requests(10) <> 0 then
    raise exception 'Expiry lifecycle must be idempotent for already-expired requests';
  end if;
end $$;

do $$$
begin
  begin
    perform public.expire_execution_approval_requests(501);
    raise exception 'Oversized expiry batch unexpectedly succeeded';
  exception when raise_exception then
    if sqlerrm = 'Oversized expiry batch unexpectedly succeeded' then raise; end if;
    if sqlerrm <> 'Approval expiry batch size must be between 1 and 500' then raise; end if;
  end;
end $$;
