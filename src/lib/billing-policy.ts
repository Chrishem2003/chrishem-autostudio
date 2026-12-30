/** Pure decision: which account and plan, if any, does a verified transaction pay for? */
export type VerifiedTransaction = {
  id: string;
  txRef: string;
  status: string;
  amount: number;
  currency: string;
  email: string;
};

export type Checkout = {
  txRef: string;
  userId: string;
  plan: string;
  amount: number;
  currency: string;
  autoRenew: boolean;
  paid: boolean;
};

export type PaymentDecision =
  | { apply: true; userId: string; plan: string; txRef: string; autoRenew: boolean }
  | { apply: false; reason: string };

const covers = (tx: VerifiedTransaction, checkout: Checkout) =>
  tx.currency.toUpperCase() === checkout.currency.toUpperCase() && tx.amount >= checkout.amount;

export function decidePayment(
  tx: VerifiedTransaction,
  byRef: Checkout | null,
  autoRenewByEmail: Checkout | null,
): PaymentDecision {
  if (tx.status !== "successful") return { apply: false, reason: "Payment was not successful." };

  // Each distinct successful transaction is money received, so each is credited once (by id).
  // Charges with an unknown reference are only accepted as auto-renewals.
  const checkout = byRef ?? autoRenewByEmail;
  if (!checkout) return { apply: false, reason: "No matching checkout." };
  if (!byRef && !checkout.autoRenew) return { apply: false, reason: "No matching checkout." };
  if (!covers(tx, checkout)) return { apply: false, reason: "Amount or currency does not match the plan." };

  return { apply: true, userId: checkout.userId, plan: checkout.plan, txRef: checkout.txRef, autoRenew: checkout.autoRenew };
}
