\set ON_ERROR_STOP on
-- Uses the isolated fixture and live worker lease from durable_step_checkpoint_storage_smoke.sql.
-- Step 2 is intentionally independent of the checkpoint fixture's step 0/1.

set role service_role;
do $$
declare
  _claim record;
  _saved boolean;
  _key text := 'autostudio:v1:20000000-0000-4000-8000-000000000011:' || repeat('c', 64) || ':2';
begin
  select * into _claim from public.claim_execution_step_action(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    2, 'step-three', repeat('c', 64), repeat('d', 64), _key, 'google_mail'
  );
  if _claim.disposition <> 'claimed' then
    raise exception 'First action claim should be granted, got %', _claim.disposition;
  end if;

  _saved := public.finalize_execution_step_action(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    repeat('c', 64), 2, repeat('d', 64), 'confirmed',
    '{"providerMessageId":"provider-123","accepted":true}'::jsonb
  );
  if not _saved then raise exception 'Confirmed provider receipt was not finalized'; end if;

  select * into _claim from public.claim_execution_step_action(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    2, 'step-three', repeat('c', 64), repeat('d', 64), _key, 'google_mail'
  );
  if _claim.disposition <> 'confirmed'
    or _claim.provider_receipt ->> 'providerMessageId' <> 'provider-123' then
    raise exception 'Confirmed receipt was not returned for safe replay suppression';
  end if;

  -- A different action payload at the same stable step identity is a hard conflict.
  select * into _claim from public.claim_execution_step_action(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    2, 'step-three', repeat('c', 64), repeat('e', 64), _key, 'google_mail'
  );
  if _claim.disposition <> 'conflict' then
    raise exception 'Changed action digest must not reuse an earlier receipt';
  end if;

  -- A claimed action with no confirmed outcome must never be automatically replayed.
  select * into _claim from public.claim_execution_step_action(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    3, 'step-four', repeat('c', 64), repeat('f', 64),
    'autostudio:v1:20000000-0000-4000-8000-000000000011:' || repeat('c', 64) || ':3',
    'http'
  );
  if _claim.disposition <> 'claimed' then
    raise exception 'First uncertain-action claim should be granted';
  end if;
  _saved := public.finalize_execution_step_action(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    repeat('c', 64), 3, repeat('f', 64), 'uncertain', '{}'::jsonb
  );
  if not _saved then raise exception 'Uncertain action state was not finalized'; end if;

  select * into _claim from public.claim_execution_step_action(
    '20000000-0000-4000-8000-000000000011',
    '50000000-0000-4000-8000-000000000011',
    '30000000-0000-4000-8000-000000000011',
    3, 'step-four', repeat('c', 64), repeat('f', 64),
    'autostudio:v1:20000000-0000-4000-8000-000000000011:' || repeat('c', 64) || ':3',
    'http'
  );
  if _claim.disposition <> 'manual_review' then
    raise exception 'Uncertain external action must route to manual review';
  end if;
end $$;
reset role;

do $$
begin
  if has_table_privilege('authenticated', 'public.execution_step_action_receipts', 'select') then
    raise exception 'Authenticated users must not read internal action receipts';
  end if;
  if has_table_privilege('anon', 'public.execution_step_action_receipts', 'select') then
    raise exception 'Anonymous users must not read internal action receipts';
  end if;
end $$;
