-- Meters AI steps run by the queue worker: 60 per user per hour.
-- The worker has no auth.uid(), so the owner is passed in and only service_role may call this.
create or replace function public.consume_ai_step_quota(_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  _used integer;
  _usage_id uuid;
begin
  if _user_id is null then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(_user_id::text || ':ai_step', 0));

  select count(*)::integer into _used
    from public.ai_usage
    where user_id = _user_id and task = 'ai_step'
      and created_at >= now() - interval '1 hour';

  if _used >= 60 then
    return null;
  end if;

  insert into public.ai_usage (user_id, task, tokens)
    values (_user_id, 'ai_step', 0)
    returning id into _usage_id;
  return _usage_id;
end;
$$;

revoke all on function public.consume_ai_step_quota(uuid) from public, anon, authenticated;
grant execute on function public.consume_ai_step_quota(uuid) to service_role;
