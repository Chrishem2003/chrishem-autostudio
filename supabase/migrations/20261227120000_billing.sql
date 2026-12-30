-- Subscriptions, prepaid AI credits and plan limits. Written only by service_role.
-- Edit prices and limits in billing_plans / credit_packs; no redeploy needed. NULL = unlimited.
-- 1 AI credit = USD 0.001 of AI use at your selling rate (provider cost x AI_MARKUP).

create table public.billing_plans (
  plan text primary key,
  rank integer not null unique,
  name text not null,
  price numeric(12,2) not null default 0 check (price >= 0),
  currency text not null default 'USD',
  purchasable boolean not null default false,
  paddle_price_id text unique,       -- pri_... of the monthly price in Paddle
  monthly_runs integer,
  ai_credits integer,
  live_automations integer
);

insert into public.billing_plans (plan, rank, name, price, purchasable, monthly_runs, ai_credits, live_automations) values
  ('free',     0,   'Free',     0,  false, 100,   50,    2),
  ('starter',  1,   'Starter',  12, true,  2000,  3000,  10),
  ('pro',      2,   'Pro',      39, true,  10000, 12000, 50),
  ('business', 3,   'Business', 99, true,  40000, 35000, 200),
  ('owner',    100, 'Owner',    0,  false, null,  null,  null);

create table public.credit_packs (
  pack text primary key,
  name text not null,
  price numeric(12,2) not null check (price > 0),
  currency text not null default 'USD',
  credits integer not null check (credits > 0),
  paddle_price_id text unique
);
insert into public.credit_packs (pack, name, price, credits) values ('boost', 'AI credit pack', 10, 5000);

create table public.subscriptions (
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null references public.billing_plans(plan),
  current_period_end timestamptz not null,
  auto_renew boolean not null default false,
  paddle_subscription_id text,
  paddle_customer_id text,
  updated_at timestamptz not null default now(),
  primary key (user_id, plan)
);

create table public.ai_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan_credits integer not null default 0 check (plan_credits >= 0),
  plan_credits_plan text,
  plan_credits_expire timestamptz,
  topup_credits integer not null default 0 check (topup_credits >= 0),
  free_granted_month date
);

create table public.ai_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  from_plan integer not null,
  from_topup integer not null,
  charged integer not null,          -- reserved until settled, then actual
  is_free boolean not null,
  settled boolean not null default false,
  created_at timestamptz not null default now()
);
create index ai_reservations_day_idx on public.ai_reservations (created_at);

create table public.billing_payments (
  transaction_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text references public.billing_plans(plan),
  pack text references public.credit_packs(pack),
  amount numeric(12,2) not null,
  currency text not null,
  paid_at timestamptz not null default now(),
  refunded_at timestamptz
);
create index billing_payments_user_idx on public.billing_payments (user_id, paid_at desc);

alter table public.billing_plans enable row level security;
alter table public.credit_packs enable row level security;
alter table public.subscriptions enable row level security;
alter table public.ai_wallets enable row level security;
alter table public.ai_reservations enable row level security;
alter table public.billing_payments enable row level security;

revoke all on public.billing_plans, public.credit_packs, public.subscriptions, public.ai_wallets,
  public.ai_reservations, public.billing_payments from public, anon, authenticated;
grant select on public.billing_plans, public.credit_packs to anon, authenticated;
grant select on public.subscriptions, public.billing_payments, public.ai_wallets to authenticated;
grant all on public.billing_plans, public.credit_packs, public.subscriptions, public.ai_wallets,
  public.ai_reservations, public.billing_payments to service_role;

create policy "billing_plans_public_read" on public.billing_plans for select to anon, authenticated using (true);
create policy "credit_packs_public_read" on public.credit_packs for select to anon, authenticated using (true);
create policy "subscriptions_select_own" on public.subscriptions for select to authenticated using (user_id = auth.uid());
create policy "billing_payments_select_own" on public.billing_payments for select to authenticated using (user_id = auth.uid());
create policy "ai_wallets_select_own" on public.ai_wallets for select to authenticated using (user_id = auth.uid());

-- Highest-ranked plan that is still paid up (renewing plans get 3 days of grace).
create or replace function public.effective_plan(_user_id uuid)
returns public.billing_plans
language sql stable security definer set search_path = public
as $$
  select p.* from public.billing_plans p
  where p.plan = coalesce(
    (select s.plan from public.subscriptions s join public.billing_plans bp on bp.plan = s.plan
      where s.user_id = _user_id
        and s.current_period_end + (case when s.auto_renew then interval '3 days' else interval '0' end) > now()
      order by bp.rank desc limit 1),
    'free')
$$;

-- Holds the worst-case cost before the provider is called. NULL means: do not call.
create or replace function public.reserve_ai_credits(
  _user_id uuid, _credits integer, _daily_cap integer, _free_daily_cap integer
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  _p public.billing_plans;
  _w public.ai_wallets;
  _month date := date_trunc('month', now())::date;
  _plan_left integer;
  _from_plan integer := 0;
  _from_topup integer := 0;
  _is_free boolean;
  _id uuid;
begin
  if _user_id is null or _credits is null or _credits < 1 then return null; end if;
  -- Serialises the platform-wide caps as well as each wallet.
  perform pg_advisory_xact_lock(hashtextextended('ai_reserve', 0));
  _p := public.effective_plan(_user_id);

  insert into public.ai_wallets (user_id) values (_user_id) on conflict (user_id) do nothing;
  select * into _w from public.ai_wallets where user_id = _user_id for update;

  if _p.plan = 'free' and _w.free_granted_month is distinct from _month
     and coalesce(_w.plan_credits_expire <= now(), true) then
    _w.plan_credits := _p.ai_credits;
    _w.plan_credits_plan := 'free';
    _w.plan_credits_expire := _month + interval '1 month';
    _w.free_granted_month := _month;
  end if;

  _plan_left := case when coalesce(_w.plan_credits_expire > now(), false) then _w.plan_credits else 0 end;
  _is_free := _p.plan = 'free' and _w.topup_credits = 0;

  if _p.plan <> 'owner' then
    _from_plan := least(_credits, _plan_left);
    _from_topup := _credits - _from_plan;
    if _from_topup > _w.topup_credits then return null; end if;
  end if;

  if _daily_cap is not null and coalesce((select sum(charged) from public.ai_reservations
      where created_at >= date_trunc('day', now())), 0) + _credits > _daily_cap then
    return null;
  end if;
  if _is_free and _free_daily_cap is not null and coalesce((select sum(charged) from public.ai_reservations
      where created_at >= date_trunc('day', now()) and is_free), 0) + _credits > _free_daily_cap then
    return null;
  end if;

  update public.ai_wallets set
    plan_credits = _w.plan_credits - _from_plan,
    plan_credits_plan = _w.plan_credits_plan,
    plan_credits_expire = _w.plan_credits_expire,
    free_granted_month = _w.free_granted_month,
    topup_credits = topup_credits - _from_topup
  where user_id = _user_id;

  insert into public.ai_reservations (user_id, from_plan, from_topup, charged, is_free)
    values (_user_id, _from_plan, _from_topup, _credits, _is_free) returning id into _id;
  return _id;
end;
$$;

-- Returns the unused part of a reservation. Never charges more than was reserved.
create or replace function public.settle_ai_credits(_id uuid, _actual integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  _r public.ai_reservations;
  _refund integer;
  _to_topup integer;
begin
  select * into _r from public.ai_reservations where id = _id and not settled for update;
  if not found then return; end if;
  _refund := greatest(_r.charged - greatest(_actual, 0), 0);
  _to_topup := least(_refund, _r.from_topup);
  update public.ai_wallets set
    topup_credits = topup_credits + _to_topup,
    plan_credits = plan_credits + least(_refund - _to_topup, _r.from_plan)
  where user_id = _r.user_id;
  update public.ai_reservations set charged = _r.charged - _refund, settled = true where id = _id;
end;
$$;

-- Records one Paddle payment exactly once. Credits exist only because money arrived.
create or replace function public.apply_paddle_payment(
  _transaction_id text, _user_id uuid, _price_id text, _amount numeric, _currency text,
  _period_end timestamptz, _subscription_id text, _customer_id text
) returns text
language plpgsql security definer set search_path = public
as $$
declare
  _plan public.billing_plans;
  _pack public.credit_packs;
  _end timestamptz := coalesce(_period_end, now() + interval '1 month');
  _uid uuid := _user_id;
begin
  if _uid is null and _subscription_id is not null then
    select user_id into _uid from public.subscriptions where paddle_subscription_id = _subscription_id limit 1;
  end if;
  if _uid is null or not exists (select 1 from auth.users where id = _uid) then return 'unknown_user'; end if;

  select * into _plan from public.billing_plans where paddle_price_id = _price_id and purchasable;
  select * into _pack from public.credit_packs where paddle_price_id = _price_id;
  if _plan.plan is null and _pack.pack is null then return 'unknown_price'; end if;

  insert into public.billing_payments (transaction_id, user_id, plan, pack, amount, currency)
    values (_transaction_id, _uid, _plan.plan, _pack.pack, _amount, _currency)
    on conflict (transaction_id) do nothing;
  if not found then return 'duplicate'; end if;

  insert into public.ai_wallets (user_id) values (_uid) on conflict (user_id) do nothing;

  if _pack.pack is not null then
    update public.ai_wallets set topup_credits = topup_credits + _pack.credits where user_id = _uid;
    return 'applied';
  end if;

  insert into public.subscriptions as s (user_id, plan, current_period_end, auto_renew, paddle_subscription_id, paddle_customer_id)
    values (_uid, _plan.plan, _end, true, _subscription_id, _customer_id)
    on conflict (user_id, plan) do update
      set current_period_end = greatest(s.current_period_end, _end), auto_renew = true,
          paddle_subscription_id = excluded.paddle_subscription_id,
          paddle_customer_id = excluded.paddle_customer_id, updated_at = now();

  -- A renewal replaces the allowance; a plan change keeps what was already paid for.
  update public.ai_wallets set
    plan_credits = _plan.ai_credits + case
      when plan_credits_plan is distinct from _plan.plan and plan_credits_plan is distinct from 'free'
        and plan_credits_expire > now() then plan_credits else 0 end,
    plan_credits_plan = _plan.plan,
    plan_credits_expire = _end + interval '3 days'
  where user_id = _uid;
  return 'applied';
end;
$$;

-- Full refund or chargeback: take back what that payment bought.
create or replace function public.apply_paddle_refund(_transaction_id text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  _pay public.billing_payments;
begin
  update public.billing_payments set refunded_at = now()
    where transaction_id = _transaction_id and refunded_at is null returning * into _pay;
  if not found then return; end if;
  if _pay.pack is not null then
    update public.ai_wallets set topup_credits = greatest(topup_credits -
      (select credits from public.credit_packs where pack = _pay.pack), 0) where user_id = _pay.user_id;
  else
    update public.subscriptions set current_period_end = now(), auto_renew = false
      where user_id = _pay.user_id and plan = _pay.plan;
    update public.ai_wallets set plan_credits = 0 where user_id = _pay.user_id and plan_credits_plan = _pay.plan;
  end if;
end;
$$;

revoke all on function public.effective_plan(uuid), public.reserve_ai_credits(uuid, integer, integer, integer),
  public.settle_ai_credits(uuid, integer),
  public.apply_paddle_payment(text, uuid, text, numeric, text, timestamptz, text, text),
  public.apply_paddle_refund(text) from public, anon, authenticated;
grant execute on function public.effective_plan(uuid), public.reserve_ai_credits(uuid, integer, integer, integer),
  public.settle_ai_credits(uuid, integer),
  public.apply_paddle_payment(text, uuid, text, numeric, text, timestamptz, text, text),
  public.apply_paddle_refund(text) to service_role;

-- The count-based AI quotas are replaced by the wallet.
drop function if exists public.consume_ai_plan_quota(text);
drop function if exists public.consume_ai_step_quota(uuid);

-- Live runs: every entry point (manual, scheduled, queue worker) inserts a run_logs row first.
create or replace function public.enforce_run_limit()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  _owner uuid;
  _limit integer;
begin
  if new.is_dry_run then return new; end if;
  select user_id into _owner from public.automations where id = new.automation_id;
  if _owner is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(_owner::text || ':live_run', 0));
  _limit := (public.effective_plan(_owner)).monthly_runs;
  if _limit is not null and (select count(*) from public.ai_usage
      where user_id = _owner and task = 'live_run' and created_at >= date_trunc('month', now())) >= _limit then
    raise exception 'PLAN_LIMIT: monthly live run allowance used up. Upgrade your plan to keep running.';
  end if;
  insert into public.ai_usage (user_id, task, tokens) values (_owner, 'live_run', 0);
  return new;
end;
$$;
create trigger run_logs_plan_limit before insert on public.run_logs
  for each row execute function public.enforce_run_limit();

create or replace function public.enforce_live_limit()
returns trigger
language plpgsql security definer set search_path = public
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
