-- Billing integrity: late or out-of-order payment notices must never cost the
-- owner credits or leave a customer's card being charged for nothing.

alter table public.billing_payments add column subscription_id text;
alter table public.ai_wallets add column credit_debt integer not null default 0 check (credit_debt >= 0);

-- Refunds and chargebacks seen, including ones that arrive before their payment.
create table public.billing_reversals (
  transaction_id text primary key,
  created_at timestamptz not null default now()
);
-- Paddle subscriptions the server still has to cancel. Removed once cancelled.
create table public.billing_cancellations (
  subscription_id text primary key,
  reason text not null,
  created_at timestamptz not null default now()
);
alter table public.billing_reversals enable row level security;
alter table public.billing_cancellations enable row level security;
revoke all on public.billing_reversals, public.billing_cancellations from public, anon, authenticated;
grant all on public.billing_reversals, public.billing_cancellations to service_role;

-- A wallet that owes credits cannot spend, whichever path reserves them.
create function public.block_spend_while_in_debt()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from public.ai_wallets where user_id = new.user_id and credit_debt > 0)
     and (public.effective_plan(new.user_id)).plan <> 'owner' then
    raise exception 'AI credits are on hold after a refunded purchase';
  end if;
  return new;
end;
$$;
create trigger ai_reservations_debt_block before insert on public.ai_reservations
  for each row execute function public.block_spend_while_in_debt();

-- New credits first repay credits that were spent and then refunded.
create function public.repay_credit_debt()
returns trigger
language plpgsql set search_path = public
as $$
declare
  _pay integer;
begin
  _pay := least(old.credit_debt, greatest(new.topup_credits - old.topup_credits, 0));
  new.topup_credits := new.topup_credits - _pay;
  new.credit_debt := new.credit_debt - _pay;
  return new;
end;
$$;
create trigger ai_wallets_repay_debt before update of topup_credits on public.ai_wallets
  for each row when (old.credit_debt > 0) execute function public.repay_credit_debt();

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
  _previous text;
begin
  if _uid is null and _subscription_id is not null then
    select user_id into _uid from public.subscriptions where paddle_subscription_id = _subscription_id limit 1;
  end if;
  if _uid is null or not exists (select 1 from auth.users where id = _uid) then return 'unknown_user'; end if;

  select * into _plan from public.billing_plans where paddle_price_id = _price_id and purchasable;
  select * into _pack from public.credit_packs where paddle_price_id = _price_id;
  if _plan.plan is null and _pack.pack is null then return 'unknown_price'; end if;

  -- Serialises with a refund of the same transaction.
  perform pg_advisory_xact_lock(hashtextextended('paddle:' || _transaction_id, 0));

  insert into public.billing_payments (transaction_id, user_id, plan, pack, amount, currency, subscription_id)
    values (_transaction_id, _uid, _plan.plan, _pack.pack, _amount, _currency, _subscription_id)
    on conflict (transaction_id) do nothing;
  if not found then return 'duplicate'; end if;

  if exists (select 1 from public.billing_reversals where transaction_id = _transaction_id) then
    update public.billing_payments set refunded_at = now() where transaction_id = _transaction_id;
    if _subscription_id is not null then
      insert into public.billing_cancellations (subscription_id, reason)
        values (_subscription_id, 'refunded') on conflict do nothing;
    end if;
    return 'reversed';
  end if;

  insert into public.ai_wallets (user_id) values (_uid) on conflict (user_id) do nothing;

  if _pack.pack is not null then
    update public.ai_wallets set topup_credits = topup_credits + _pack.credits where user_id = _uid;
    return 'applied';
  end if;

  -- The same plan bought twice: the older subscription would keep charging unseen.
  select paddle_subscription_id into _previous from public.subscriptions
    where user_id = _uid and plan = _plan.plan and auto_renew for update;
  if _previous is distinct from _subscription_id and _previous is not null and _subscription_id is not null then
    insert into public.billing_cancellations (subscription_id, reason)
      values (_previous, 'replaced') on conflict do nothing;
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

create or replace function public.apply_paddle_refund(_transaction_id text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  _pay public.billing_payments;
  _credits integer;
  _have integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('paddle:' || _transaction_id, 0));
  insert into public.billing_reversals (transaction_id) values (_transaction_id) on conflict do nothing;

  update public.billing_payments set refunded_at = now()
    where transaction_id = _transaction_id and refunded_at is null returning * into _pay;
  if not found then return; end if;

  if _pay.pack is not null then
    select credits into _credits from public.credit_packs where pack = _pay.pack;
    select topup_credits into _have from public.ai_wallets where user_id = _pay.user_id for update;
    update public.ai_wallets set
      topup_credits = topup_credits - least(_have, _credits),
      credit_debt = credit_debt + greatest(_credits - _have, 0)
    where user_id = _pay.user_id;
  elsif not exists (select 1 from public.billing_payments
      where user_id = _pay.user_id and plan = _pay.plan and refunded_at is null and paid_at > _pay.paid_at) then
    -- Only a refund of the latest charge ends access; refunding an old month does not.
    insert into public.billing_cancellations (subscription_id, reason)
      select paddle_subscription_id, 'refunded' from public.subscriptions
       where user_id = _pay.user_id and plan = _pay.plan and paddle_subscription_id is not null
      on conflict do nothing;
    -- Past the three-day renewal grace, so access ends now.
    update public.subscriptions set current_period_end = now() - interval '4 days', updated_at = now()
      where user_id = _pay.user_id and plan = _pay.plan;
    update public.ai_wallets set plan_credits = 0 where user_id = _pay.user_id and plan_credits_plan = _pay.plan;
  end if;
end;
$$;

revoke all on function public.block_spend_while_in_debt(), public.repay_credit_debt() from public, anon, authenticated;
