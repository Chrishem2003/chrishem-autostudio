-- Smoke coverage for the one-time approval resume authorization gate.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'execution_approval_requests'
       and column_name = 'resume_authorized_at'
  ) then
    raise exception 'resume authorization marker column is missing';
  end if;

  if to_regprocedure('public.authorize_execution_approval_resume(uuid)') is null then
    raise exception 'approval resume authorization RPC is missing';
  end if;

  if has_function_privilege('anon', 'public.authorize_execution_approval_resume(uuid)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.authorize_execution_approval_resume(uuid)', 'EXECUTE') then
    raise exception 'approval resume authorization must not be callable by browser roles';
  end if;
end;
$$;

set role service_role;
select public.authorize_execution_approval_resume(gen_random_uuid()) = false
  as missing_approval_is_rejected;
reset role;
