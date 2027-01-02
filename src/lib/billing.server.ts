import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { PaddleAction } from "@/lib/paddle-event";
import { cancelSubscriptionNow } from "@/lib/paddle.server";

/** Billing tables are not in the generated Database type. */
export const billingDb = () => supabaseAdmin as unknown as SupabaseClient;

/** After an upgrade, stop the lower subscription so the card is not charged twice. */
async function cancelLowerPlans(subscriptionId: string) {
  const db = billingDb();
  const [{ data: plans }, mine] = await Promise.all([
    db.from("billing_plans").select("plan, rank"),
    db.from("subscriptions").select("user_id, plan").eq("paddle_subscription_id", subscriptionId).maybeSingle(),
  ]);
  if (mine.error) throw new Error("Could not check other subscriptions.");
  if (!mine.data) return;
  const rank = (plan: string) => (plans ?? []).find((p) => p.plan === plan)?.rank ?? 0;
  const others = await db.from("subscriptions").select("plan, paddle_subscription_id")
    .eq("user_id", mine.data.user_id).eq("auto_renew", true).neq("plan", mine.data.plan);
  if (others.error) throw new Error("Could not check other subscriptions.");
  for (const other of others.data ?? []) {
    if (!other.paddle_subscription_id || rank(other.plan) > rank(mine.data.plan)) continue;
    await cancelSubscriptionNow(other.paddle_subscription_id);
    await db.from("subscriptions").update({ auto_renew: false, current_period_end: new Date().toISOString() })
      .eq("user_id", mine.data.user_id).eq("plan", other.plan);
  }
}

/** Cancels in Paddle whatever the database has queued; a failure is retried by the next delivery. */
async function runQueuedCancellations() {
  const db = billingDb();
  const { data, error } = await db.from("billing_cancellations").select("subscription_id").limit(20);
  if (error) throw new Error("Could not check queued cancellations.");
  for (const row of data ?? []) {
    await cancelSubscriptionNow(row.subscription_id);
    await db.from("subscriptions").update({ auto_renew: false }).eq("paddle_subscription_id", row.subscription_id);
    const { error: removeError } = await db.from("billing_cancellations").delete().eq("subscription_id", row.subscription_id);
    if (removeError) throw new Error("Could not clear a queued cancellation.");
  }
}

/** Applies a signature-checked event. Every branch is safe to repeat. */
export async function applyPaddleAction(action: PaddleAction) {
  if (action.type === "payment") {
    const { data, error } = await billingDb().rpc("apply_paddle_payment", {
      _transaction_id: action.transactionId, _user_id: action.userId, _price_id: action.priceId,
      _amount: action.amount, _currency: action.currency, _period_end: action.periodEnd,
      _subscription_id: action.subscriptionId, _customer_id: action.customerId,
    });
    if (error) throw new Error("Payment could not be recorded.");
    // Money received but not matched: fail so Paddle retries and it shows in their dashboard.
    if (data !== "applied" && data !== "duplicate" && data !== "reversed") throw new Error(`Unmatched payment (${data}).`);
    if (action.subscriptionId && data !== "reversed") await cancelLowerPlans(action.subscriptionId);
    await runQueuedCancellations();
  } else if (action.type === "cancelled") {
    const { error } = await billingDb().from("subscriptions").update({ auto_renew: false })
      .eq("paddle_subscription_id", action.subscriptionId);
    if (error) throw new Error("Could not record the cancellation.");
  } else if (action.type === "refund") {
    const { error } = await billingDb().rpc("apply_paddle_refund", { _transaction_id: action.transactionId });
    if (error) throw new Error("Could not record the refund.");
    await runQueuedCancellations();
  }
}
