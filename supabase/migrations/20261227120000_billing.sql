-- Subscriptions and plan limits. Money and entitlements are written only by service_role.
-- Edit prices and limits in billing_plans; no redeploy needed. NULL limit = unlimited.

create table public.billing_plans (
  plan text primary key,
  rank integer not null unique,
  name text not null,
  price numeric(12,2) not null default 0 check (price >= 0),
  currency text not null default 'UGX',
  purchasable boolean not null default false,
  flw_payment_plan_id text,          -- set to offer card auto-renew
  monthly_runs integer,
  monthly_ai_steps integer,
  monthly_ai_plans integer,
  live_automations integer
);

insert into public.billing_plans
  (plan, rank, name, price, purchasable, monthly_runs, monthly_ai_steps, monthly_ai_plans, live_automations)
values
  ('free',    0,   'Free',    0,      false, 100,   20,   10,   2),
  ('starter', 1,   'Starter', 35000,  true,  2000,  500,  100,  10),
  ('pro',     2,   'Pro',     110000, true,  10000, 3000, 500,  50),
  ('owner',   100, 'Owner',   0,      false, null,  null, null, null);

create table public.subscriptions (
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null references public.billing_plans(plan),
  current_period_end timestamptz not null,
  auto_renew boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, plan)
);

create table public.billing_checkouts (
  tx_ref text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null references public.billing_plans(plan),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null,
  email text not null,
  auto_renew boolean not null default false,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index billing_checkouts_renewal_idx on public.billing_checkouts (lower(email), currency, amount) where auto_renew;

create table public.billing_payments (
  transaction_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  tx_ref text not null,
  plan text not null references public.billing_plans(plan),
  amount numeric(12,2) not null,
  currency text not null,
  paid_at timestamptz not null default now()
);
create index billing_payments_user_idx on public.billing_payments (user_id, paid_at desc);

alter table public.billing_plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.billing_checkouts enable row level security;
alter table public.billing_payments enable row level security;

revoke all on public.billing_plans, public.subscriptions, public.billing_checkouts, public.billing_payments
  from public, anon, authenticated;
grant select on public.billing_plans to anon, authenticated;
grant select on public.subscriptions, public.billing_payments to authenticated;
grant all on public.billing_plans, public.subscriptions, public.billing_checkouts, public.billing_payments to service_role;

create policy "billing_plans_public_read" on public.billing_plans for select to anon, authenticated using (true);
create policy "subscriptions_select_own" on public.subscriptions for select to authenticated using (user_id = auth.uid());
create policy "billing_payments_select_own" on public.billing_payments for select to authenticated using (user_id = auth.uid());

-- Highest-ranked plan that is still paid up (auto-renew gets 3 days of grace).
create or replace function public.effective_plan(_user_id uuid)
returns public.billing_plans
language sql
stable
security definer
set search_path = public
as $$
  select p.* from public.billing_plans p
  where p.plan = coalesce(
    (select s.plan from public.subscriptions s join public.billing_plans bp on bp.plan = s.plan
      where s.user_id = _user_id
        and s.current_period_end + (case when s.auto_renew then interval '3 days' else interval '0' end) > now()
      order by bp.rank desc limit 1),
    'free')
$$;
revoke all on function public.effective_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_plan(uuid) to service_role;

-- Records one verified payment exactly once and extends that plan by a month.
create or replace function public.apply_billing_payment(
  _transaction_id text, _user_id uuid, _tx_ref text, _plan text,
  _amount numeric, _currency text, _auto_renew boolean
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.billing_payments (transaction_id, user_id, tx_ref, plan, amount, currency)
    values (_transaction_id, _user_id, _tx_ref, _plan, _amount, _currency)
    on conflict (transaction_id) do nothing;
  if not found then
    return false;
  end if;

  insert into public.subscriptions as s (user_id, plan, current_period_end, auto_renew)
    values (_user_id, _plan, now() + interval '1 month', _auto_renew)
    on conflict (user_id, plan) do update
      set current_period_end = greatest(s.current_period_end, now()) + interval '1 month',
          auto_renew = s.auto_renew or excluded.auto_renew,
          updated_at = now();

  update public.billing_checkouts set paid_at = coalesce(paid_at, now()) where tx_ref = _tx_ref;
  return true;
end;
$$;
revoke all on function public.apply_billing_payment(text, uuid, text, text, numeric, text, boolean) from public, anon, authenticated;
grant execute on function public.apply_billing_payment(text, uuid, text, text, numeric, text, boolean) to service_role;

-- One gate for every metered thing: hourly burst cap + monthly plan allowance.
create or replace function public.consume_usage(_user_id uuid, _task text, _monthly integer, _hourly integer)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  _usage_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(_user_id::text || ':' || _task, 0));

  if _hourly is not null and (select count(*) from public.ai_usage
      where user_id = _user_id and task = _task and created_at >= now() - interval '1 hour') >= _hourly then
    return null;
  end if;
  if _monthly is not null and (select count(*) from public.ai_usage
      where user_id = _user_id and task = _task and created_at >= date_trunc('month', now())) >= _monthly then
    return null;
  end if;

  insert into public.ai_usage (user_id, task, tokens) values (_user_id, _task, 0) returning id into _usage_id;
  return _usage_id;
end;
$$;
revoke all on function public.consume_usage(uuid, text, integer, integer) from public, anon, authenticated;

create or replace function public.consume_ai_plan_quota(_task text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  _user_id uuid := auth.uid();
  _p public.billing_plans;
begin
  if _user_id is null then return null; end if;
  if _task is distinct from 'compose_flow' then raise exception 'Unsupported AI quota task'; end if;
  _p := public.effective_plan(_user_id);
  return public.consume_usage(_user_id, _task, _p.monthly_ai_plans, case when _p.plan = 'owner' then null else 20 end);
end;
$$;

create or replace function public.consume_ai_step_quota(_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  _p public.billing_plans;
begin
  if _user_id is null then return null; end if;
  _p := public.effective_plan(_user_id);
  return public.consume_usage(_user_id, 'ai_step', _p.monthly_ai_steps, case when _p.plan = 'owner' then null else 60 end);
end;
$$;

-- Live runs: every entry point (manual, scheduled, queue worker) inserts a run_logs row first.
create or replace function public.enforce_run_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _owner uuid;
begin
  if new.is_dry_run then return new; end if;
  select user_id into _owner from public.automations where id = new.automation_id;
  if _owner is null then return new; end if;
  if public.consume_usage(_owner, 'live_run', (public.effective_plan(_owner)).monthly_runs, null) is null then
    raise exception 'PLAN_LIMIT: monthly live run allowance used up. Upgrade your plan to keep running.';
  end if;
  return new;
end;
$$;
create trigger run_logs_plan_limit before insert on public.run_logs
  for each row execute function public.enforce_run_limit();

create or replace function public.enforce_live_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _limit integer;
begin
  if new.status::text <> 'live' then return new; end if;
  if tg_op = 'UPDATE' and old.status::text = 'live' and old.user_id = new.user_id then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || ':live_limit', 0));
  _limit := (public.effective_plan(new.user_id)).live_automations;
  if _limit is not null and (select count(*) from public.automations
      where user_id = new.user_id and status::text = 'live' and id <> new.id) >= _limit then
    raise exception 'PLAN_LIMIT: your plan allows % live automations. Pause one or upgrade.', _limit;
  end if;
  return new;
end;
$$;
create trigger automations_plan_limit before insert or update on public.automations
  for each row execute function public.enforce_live_limit();
