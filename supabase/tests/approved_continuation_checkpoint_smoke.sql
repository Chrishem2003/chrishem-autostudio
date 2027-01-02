do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'execution_approval_requests'
       and column_name = 'resume_consumed_at'
  ) then
    raise exception 'resume consumption marker column is missing';
  end if;

  if to_regprocedure('public.seed_execution_approval_continuation(uuid,uuid,uuid,uuid)') is null then
    raise exception 'approved continuation checkpoint RPC is missing';
  end if;

  if has_function_privilege('anon', 'public.seed_execution_approval_continuation(uuid,uuid,uuid,uuid)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.seed_execution_approval_continuation(uuid,uuid,uuid,uuid)', 'EXECUTE') then
    raise exception 'continuation checkpoint RPC must not be callable by browser roles';
  end if;

  if not has_function_privilege('service_role', 'public.seed_execution_approval_continuation(uuid,uuid,uuid,uuid)', 'EXECUTE') then
    raise exception 'service_role must be able to seed approved continuation checkpoints';
  end if;
end;
$$;

set role service_role;
do $$
begin
  if (select count(*) from public.seed_execution_approval_continuation(
    gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()
  )) <> 0 then
    raise exception 'missing or unauthorized approval must not seed a continuation';
  end if;
end;
$$;
reset role;
