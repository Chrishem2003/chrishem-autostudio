import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type BillingPlan = {
  plan: string; rank: number; name: string; price: number; currency: string; purchasable: boolean;
  monthlyRuns: number | null; aiCredits: number | null; liveAutomations: number | null;
};
export type CreditPack = { pack: string; name: string; price: number; currency: string; credits: number };

type PlanRow = {
  plan: string; rank: number; name: string; price: number | string; currency: string; purchasable: boolean;
  paddle_price_id: string | null; monthly_runs: number | null; ai_credits: number | null; live_automations: number | null;
};
type PackRow = CreditPack & { paddle_price_id: string | null };

async function loadCatalog() {
  const { billingDb } = await import("@/lib/billing.server");
  const [plans, packs] = await Promise.all([
    billingDb().from("billing_plans").select("*").order("rank"),
    billingDb().from("credit_packs").select("*").order("price"),
  ]);
  if (plans.error || packs.error) throw new Error("Could not load plans.");
  return { plans: (plans.data ?? []) as PlanRow[], packs: (packs.data ?? []) as PackRow[] };
}

const toPlan = (row: PlanRow): BillingPlan => ({
  plan: row.plan, rank: row.rank, name: row.name, price: Number(row.price), currency: row.currency,
  purchasable: row.purchasable, monthlyRuns: row.monthly_runs, aiCredits: row.ai_credits,
  liveAutomations: row.live_automations,
});
const toPack = (p: PackRow): CreditPack => ({ pack: p.pack, name: p.name, price: Number(p.price), currency: p.currency, credits: p.credits });

/** Public price list. */
export const listPlans = createServerFn({ method: "GET" }).handler(async () => {
  const { plans, packs } = await loadCatalog();
  return { plans: plans.filter((p) => p.plan !== "owner").map(toPlan), packs: packs.map(toPack) };
});

export const getBillingOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { billingDb } = await import("@/lib/billing.server");
    const { plans, packs } = await loadCatalog();
    const db = billingDb();
    const [subs, payments, wallet] = await Promise.all([
      db.from("subscriptions").select("plan, current_period_end, auto_renew, paddle_customer_id").eq("user_id", context.userId),
      db.from("billing_payments").select("transaction_id, plan, pack, amount, currency, paid_at, refunded_at")
        .eq("user_id", context.userId).order("paid_at", { ascending: false }).limit(12),
      db.from("ai_wallets").select("plan_credits, plan_credits_expire, topup_credits, free_granted_month").eq("user_id", context.userId).maybeSingle(),
    ]);
    if (subs.error || payments.error || wallet.error) throw new Error("Could not load your subscription.");

    const rows = (subs.data ?? []) as Array<{ plan: string; current_period_end: string; auto_renew: boolean; paddle_customer_id: string | null }>;
    const active = rows
      .filter((s) => s.current_period_end === "infinity" ||
        Date.parse(s.current_period_end) + (s.auto_renew ? 3 * 86_400_000 : 0) > Date.now())
      .map((s) => ({ ...s, rank: plans.find((p) => p.plan === s.plan)?.rank ?? 0 }))
      .sort((a, b) => b.rank - a.rank)[0];
    const current = plans.find((p) => p.plan === (active?.plan ?? "free"));
    if (!current) throw new Error("Plans are not configured.");

    const w = wallet.data as { plan_credits: number; plan_credits_expire: string | null; topup_credits: number; free_granted_month: string | null } | null;
    const month = new Date().toISOString().slice(0, 7);
    const unexpired = w?.plan_credits_expire && Date.parse(w.plan_credits_expire) > Date.now() ? w.plan_credits : 0;
    // Free credits are granted on first use each month.
    const freeNotYetGranted = current.plan === "free" && !unexpired && w?.free_granted_month?.slice(0, 7) !== month;

    const count = async (query: PromiseLike<{ count: number | null }>) => (await query).count ?? 0;
    const monthStart = `${month}-01T00:00:00Z`;

    return {
      plan: toPlan(current),
      renewsOrEndsAt: active && active.current_period_end !== "infinity" ? active.current_period_end : null,
      autoRenew: active?.auto_renew ?? false,
      canManage: rows.some((s) => s.paddle_customer_id),
      credits: current.plan === "owner" ? null : {
        plan: freeNotYetGranted ? current.ai_credits ?? 0 : unexpired,
        topup: w?.topup_credits ?? 0,
      },
      usage: {
        runs: await count(db.from("ai_usage").select("id", { count: "exact", head: true })
          .eq("user_id", context.userId).eq("task", "live_run").gte("created_at", monthStart)),
        liveAutomations: await count(db.from("automations").select("id", { count: "exact", head: true })
          .eq("user_id", context.userId).eq("status", "live")),
      },
      plans: plans.filter((p) => p.plan !== "owner").map(toPlan),
      packs: packs.map(toPack),
      payments: (payments.data ?? []) as Array<{ transaction_id: string; plan: string | null; pack: string | null; amount: number; currency: string; paid_at: string; refunded_at: string | null }>,
    };
  });

export const startCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ kind: z.enum(["plan", "pack"]), id: z.string().max(40) }).parse(d))
  .handler(async ({ data, context }) => {
    const { billingDb } = await import("@/lib/billing.server");
    const { createTransaction } = await import("@/lib/paddle.server");
    const { plans, packs } = await loadCatalog();

    let priceId: string | null | undefined;
    if (data.kind === "pack") {
      priceId = packs.find((p) => p.pack === data.id)?.paddle_price_id;
    } else {
      const plan = plans.find((p) => p.plan === data.id && p.purchasable);
      priceId = plan?.paddle_price_id;
      const { data: subs, error } = await billingDb().from("subscriptions")
        .select("plan, current_period_end, auto_renew").eq("user_id", context.userId);
      if (error) throw new Error("Could not check your subscription.");
      for (const sub of (subs ?? []) as Array<{ plan: string; current_period_end: string; auto_renew: boolean }>) {
        const active = sub.current_period_end === "infinity" || Date.parse(sub.current_period_end) > Date.now();
        if (!active || !plan) continue;
        const rank = plans.find((p) => p.plan === sub.plan)?.rank ?? 0;
        if (rank > plan.rank) throw new Error("You have a higher plan. Cancel it first; you can switch when it ends.");
        if (sub.plan === plan.plan && sub.auto_renew) throw new Error("You are already on this plan.");
      }
    }
    if (!priceId) throw new Error("That item is not available yet.");
    return { transactionId: await createTransaction(priceId, context.userId) };
  });

export const openBillingPortal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { billingDb } = await import("@/lib/billing.server");
    const { portalUrl } = await import("@/lib/paddle.server");
    const { data } = await billingDb().from("subscriptions").select("paddle_customer_id")
      .eq("user_id", context.userId).not("paddle_customer_id", "is", null)
      .order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (!data?.paddle_customer_id) throw new Error("No subscription to manage yet.");
    return { url: await portalUrl(data.paddle_customer_id as string) };
  });
