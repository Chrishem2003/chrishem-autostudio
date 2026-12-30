import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type BillingPlan = {
  plan: string; rank: number; name: string; price: number; currency: string; purchasable: boolean;
  autoRenewAvailable: boolean; monthlyRuns: number | null; monthlyAiSteps: number | null;
  monthlyAiPlans: number | null; liveAutomations: number | null;
};

type PlanRow = {
  plan: string; rank: number; name: string; price: number | string; currency: string; purchasable: boolean;
  flw_payment_plan_id: string | null; monthly_runs: number | null; monthly_ai_steps: number | null;
  monthly_ai_plans: number | null; live_automations: number | null;
};

async function loadPlans(): Promise<PlanRow[]> {
  const { billingDb } = await import("@/lib/billing.server");
  const { data, error } = await billingDb().from("billing_plans").select("*").order("rank");
  if (error) throw new Error("Could not load plans.");
  return (data ?? []) as PlanRow[];
}

const toPlan = (row: PlanRow): BillingPlan => ({
  plan: row.plan, rank: row.rank, name: row.name, price: Number(row.price), currency: row.currency,
  purchasable: row.purchasable, autoRenewAvailable: Boolean(row.flw_payment_plan_id),
  monthlyRuns: row.monthly_runs, monthlyAiSteps: row.monthly_ai_steps,
  monthlyAiPlans: row.monthly_ai_plans, liveAutomations: row.live_automations,
});

/** Public price list. */
export const listPlans = createServerFn({ method: "GET" }).handler(async () =>
  (await loadPlans()).filter((p) => p.plan !== "owner").map(toPlan),
);

export const getBillingOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { billingDb } = await import("@/lib/billing.server");
    const rows = await loadPlans();
    const [subs, payments] = await Promise.all([
      billingDb().from("subscriptions").select("plan, current_period_end, auto_renew").eq("user_id", context.userId),
      billingDb().from("billing_payments").select("transaction_id, plan, amount, currency, paid_at")
        .eq("user_id", context.userId).order("paid_at", { ascending: false }).limit(12),
    ]);
    if (subs.error || payments.error) throw new Error("Could not load your subscription.");

    const active = ((subs.data ?? []) as Array<{ plan: string; current_period_end: string; auto_renew: boolean }>)
      .map((s) => ({ ...s, row: rows.find((r) => r.plan === s.plan) }))
      .filter((s) => s.current_period_end === "infinity" ||
        Date.parse(s.current_period_end) + (s.auto_renew ? 3 * 86_400_000 : 0) > Date.now())
      .sort((a, b) => (b.row?.rank ?? 0) - (a.row?.rank ?? 0))[0];

    const current = rows.find((r) => r.plan === (active?.plan ?? "free"));
    if (!current) throw new Error("Plans are not configured.");

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    const used = async (task: string) => {
      const { count } = await billingDb().from("ai_usage").select("id", { count: "exact", head: true })
        .eq("user_id", context.userId).eq("task", task).gte("created_at", monthStart);
      return count ?? 0;
    };
    const live = await billingDb().from("automations").select("id", { count: "exact", head: true })
      .eq("user_id", context.userId).eq("status", "live");

    return {
      plan: toPlan(current),
      renewsOrEndsAt: active && active.current_period_end !== "infinity" ? active.current_period_end : null,
      autoRenew: active?.auto_renew ?? false,
      usage: {
        runs: await used("live_run"), aiSteps: await used("ai_step"),
        aiPlans: await used("compose_flow"), liveAutomations: live.count ?? 0,
      },
      plans: rows.filter((r) => r.plan !== "owner").map(toPlan),
      payments: (payments.data ?? []) as Array<{ transaction_id: string; plan: string; amount: number; currency: string; paid_at: string }>,
    };
  });

export const startCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ plan: z.string().max(40), autoRenew: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const appUrl = process.env["APP_URL"];
    if (!appUrl) throw new Error("Payments are not set up on this deployment yet.");
    const { billingDb } = await import("@/lib/billing.server");
    const { createHostedCheckout } = await import("@/lib/flutterwave.server");

    const rows = await loadPlans();
    const plan = rows.find((r) => r.plan === data.plan && r.purchasable);
    if (!plan) throw new Error("That plan is not available.");

    const { data: subs, error: subsError } = await billingDb().from("subscriptions")
      .select("plan, current_period_end, auto_renew").eq("user_id", context.userId);
    if (subsError) throw new Error("Could not check your subscription.");
    for (const sub of (subs ?? []) as Array<{ plan: string; current_period_end: string; auto_renew: boolean }>) {
      const active = sub.current_period_end === "infinity" || Date.parse(sub.current_period_end) > Date.now();
      if (!active) continue;
      if ((rows.find((r) => r.plan === sub.plan)?.rank ?? 0) > plan.rank) throw new Error("You already have a higher plan.");
      if (sub.plan === plan.plan && sub.auto_renew) throw new Error("This plan already renews automatically.");
      // Otherwise the card would keep being charged for both plans.
      if (sub.auto_renew) throw new Error("Cancel your current auto-renew first (link in your Flutterwave receipt), then switch plans.");
    }

    const { data: user } = await context.supabase.auth.getUser();
    const email = user.user?.email?.toLowerCase();
    if (!email) throw new Error("Your account needs an email address to pay.");

    const autoRenew = data.autoRenew && Boolean(plan.flw_payment_plan_id);
    const txRef = `as-${crypto.randomUUID()}`;
    const { error } = await billingDb().from("billing_checkouts").insert({
      tx_ref: txRef, user_id: context.userId, plan: plan.plan, amount: Number(plan.price),
      currency: plan.currency, email, auto_renew: autoRenew,
    });
    if (error) throw new Error("Could not start checkout.");

    const link = await createHostedCheckout({
      txRef, amount: Number(plan.price), currency: plan.currency, email,
      redirectUrl: new URL("/billing", appUrl).toString(),
      title: `AutoStudio ${plan.name}`,
      paymentPlanId: autoRenew ? plan.flw_payment_plan_id : null,
    });
    return { link };
  });

/** Called when Flutterwave redirects back, so the upgrade shows without waiting for the webhook. */
export const confirmPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ transactionId: z.string().regex(/^\d{1,20}$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { fulfilTransaction } = await import("@/lib/billing.server");
    const result = await fulfilTransaction(data.transactionId);
    return result.paid && result.userId === context.userId
      ? { paid: true as const, plan: result.plan }
      : { paid: false as const, plan: null };
  });
