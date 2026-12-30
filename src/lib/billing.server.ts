import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decidePayment, type Checkout, type VerifiedTransaction } from "@/lib/billing-policy";
import { verifyTransaction } from "@/lib/flutterwave.server";

/** Billing tables are not in the generated Database type. */
export const billingDb = () => supabaseAdmin as unknown as SupabaseClient;

type CheckoutRow = {
  tx_ref: string; user_id: string; plan: string; amount: number | string;
  currency: string; auto_renew: boolean; paid_at: string | null;
};
const toCheckout = (row: CheckoutRow): Checkout => ({
  txRef: row.tx_ref, userId: row.user_id, plan: row.plan, amount: Number(row.amount),
  currency: row.currency, autoRenew: row.auto_renew, paid: Boolean(row.paid_at),
});

async function findCheckouts(tx: VerifiedTransaction) {
  const columns = "tx_ref, user_id, plan, amount, currency, auto_renew, paid_at";
  const byRef = await billingDb().from("billing_checkouts").select(columns).eq("tx_ref", tx.txRef).maybeSingle();
  if (byRef.error) throw new Error("Could not look up the checkout.");
  if (byRef.data) return { byRef: toCheckout(byRef.data as CheckoutRow), byEmail: null };

  // Renewal charges made by Flutterwave carry their own reference.
  const byEmail = await billingDb().from("billing_checkouts").select(columns)
    .eq("email", tx.email.toLowerCase()).eq("currency", tx.currency).eq("amount", tx.amount)
    .eq("auto_renew", true).not("paid_at", "is", null)
    .order("paid_at", { ascending: false }).limit(1).maybeSingle();
  if (byEmail.error) throw new Error("Could not look up the subscription.");
  return { byRef: null, byEmail: byEmail.data ? toCheckout(byEmail.data as CheckoutRow) : null };
}

/** Verifies with Flutterwave, then records the payment once. Safe to call repeatedly. */
export async function fulfilTransaction(transactionId: string) {
  const tx = await verifyTransaction(transactionId);
  const { byRef, byEmail } = await findCheckouts(tx);
  const decision = decidePayment(tx, byRef, byEmail);
  if (!decision.apply) return { paid: false as const, reason: decision.reason };

  const { error } = await billingDb().rpc("apply_billing_payment", {
    _transaction_id: tx.id, _user_id: decision.userId, _tx_ref: decision.txRef, _plan: decision.plan,
    _amount: tx.amount, _currency: tx.currency, _auto_renew: decision.autoRenew,
  });
  if (error) throw new Error("Payment verified but could not be recorded. It will be retried.");
  return { paid: true as const, userId: decision.userId, plan: decision.plan };
}

export async function stopAutoRenew(email: string) {
  const { data, error } = await billingDb().from("billing_checkouts")
    .select("user_id").eq("email", email.toLowerCase()).eq("auto_renew", true);
  if (error) throw new Error("Could not look up the subscription.");
  const users = [...new Set((data ?? []).map((row) => row.user_id as string))];
  if (!users.length) return;
  const off = await billingDb().from("subscriptions").update({ auto_renew: false }).in("user_id", users);
  const stale = await billingDb().from("billing_checkouts").update({ auto_renew: false }).eq("email", email.toLowerCase());
  if (off.error || stale.error) throw new Error("Could not stop auto-renew.");
}
