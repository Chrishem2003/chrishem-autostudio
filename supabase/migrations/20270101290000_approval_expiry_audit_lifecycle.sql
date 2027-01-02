-- Expire abandoned approval requests through an auditable, bounded service operation.
-- Expiry is a terminal decision state; it never authorizes workflow continuation.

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

  if old.status = 'pending' and new.status in ('approved', 'rejected', 'expired', 'cancelled') then
    insert into public.execution_approval_events
      (approval_request_id, automation_id, actor_id, event_type, reason)
    values (
      new.id,
      new.automation_id,
      case when new.status = 'expired' then null else new.decided_by end,
      new.status,
      new.decision_reason
    );
  end if;
  return new;
end;
$$;

revoke all on function public.record_execution_approval_event()
  from public, anon, authenticated, service_role;

create or replace function public.expire_execution_approval_requests(_batch_size integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  _expired_count integer := 0;
begin
  if _batch_size < 1 or _batch_size > 500 then
    raise exception 'Approval expiry batch size must be between 1 and 500';
  end if;

  with candidates as (
    select id
      from public.execution_approval_requests
     where status = 'pending'
       and expires_at <= now()
     order by expires_at asc, created_at asc
     for update skip locked
     limit _batch_size
  )
  update public.execution_approval_requests request
     set status = 'expired',
         decided_by = null,
         decided_at = now(),
         decision_reason = 'Approval expired before a reviewer decision.',
         updated_at = now()
    from candidates
   where request.id = candidates.id
     and request.status = 'pending'
     and request.expires_at <= now();

  get diagnostics _expired_count = row_count;
  return _expired_count;
end;
$$;

revoke all on function public.expire_execution_approval_requests(integer)
  from public, anon, authenticated;
grant execute on function public.expire_execution_approval_requests(integer)
  to service_role;

comment on function public.expire_execution_approval_requests(integer) is
  'Expires a bounded batch of overdue pending approvals and writes immutable expiry events; does not resume or retry workflows.';
