-- Verify plan limits are enforced atomically before queued workflow side effects.
do $$
declare
  v_user uuid := '00000000-0000-4000-8000-000000000043';
  v_automation uuid := '00000000-0000-4000-8000-000000000143';
  v_job_1 uuid := '00000000-0000-4000-8000-000000000243';
  v_job_2 uuid := '00000000-0000-4000-8000-000000000244';
  v_job_3 uuid := '00000000-0000-4000-8000-000000000245';
  v_claimed boolean;
begin
  insert into auth.users(id) values (v_user);
  update public.automation_billing_accounts
     set plan_code = 'free', subscription_status = 'active',
         period_ends_at = date_trunc('month', now()) + interval '1 month'
   where user_id = v_user;

  insert into public.automations(id, user_id, name, status, flow_json)
  values (v_automation, v_user, 'Entitlement smoke workflow', 'live', '{}'::jsonb);

  v_claimed := public.claim_automation_execution_entitlement(v_user, v_automation, v_job_1);
  if not v_claimed then raise exception 'first free execution slot should be granted'; end if;

  v_claimed := public.claim_automation_execution_entitlement(v_user, v_automation, v_job_2);
  if v_claimed then raise exception 'free plan concurrency limit was not enforced'; end if;

  if not public.heartbeat_automation_execution_entitlement(v_user, v_job_1) then
    raise exception 'active execution entitlement heartbeat failed';
  end if;
  if not public.finish_automation_execution_entitlement(v_user, v_job_1) then
    raise exception 'execution entitlement could not be finished';
  end if;

  v_claimed := public.claim_automation_execution_entitlement(v_user, v_automation, v_job_2);
  if not v_claimed then raise exception 'slot should be reusable after completion'; end if;

  -- Expired leases must not permanently consume concurrency capacity.
  update public.automation_execution_entitlements
     set lease_expires_at = now() - interval '1 minute'
   where job_id = v_job_2;
  v_claimed := public.claim_automation_execution_entitlement(v_user, v_automation, v_job_3);
  if not v_claimed then raise exception 'expired execution lease should not block capacity'; end if;
end;
$$;
