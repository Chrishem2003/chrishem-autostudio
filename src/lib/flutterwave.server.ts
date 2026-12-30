/** Flutterwave v3 REST. Server-only; the secret key never reaches the browser. */
import { createHash, timingSafeEqual } from "node:crypto";
import type { VerifiedTransaction } from "@/lib/billing-policy";

const API = "https://api.flutterwave.com/v3";

function secretKey() {
  const key = process.env["FLW_SECRET_KEY"];
  if (!key) throw new Error("Payments are not set up on this deployment yet.");
  return key;
}

async function call(path: string, init?: RequestInit) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${secretKey()}`, "Content-Type": "application/json" },
  });
  const body = (await response.json().catch(() => null)) as { status?: string; data?: Record<string, unknown> } | null;
  if (!response.ok || body?.status !== "success" || !body.data) {
    throw new Error(`Payment provider request failed (HTTP ${response.status}).`);
  }
  return body.data;
}

export async function createHostedCheckout(input: {
  txRef: string; amount: number; currency: string; email: string;
  redirectUrl: string; title: string; paymentPlanId?: string | null;
}): Promise<string> {
  const data = await call("/payments", {
    method: "POST",
    body: JSON.stringify({
      tx_ref: input.txRef,
      amount: input.amount,
      currency: input.currency,
      redirect_url: input.redirectUrl,
      customer: { email: input.email },
      customizations: { title: input.title },
      // Recurring charges work on cards only; one-off passes also accept mobile money.
      ...(input.paymentPlanId
        ? { payment_plan: input.paymentPlanId, payment_options: "card" }
        : input.currency === "UGX" ? { payment_options: "mobilemoneyuganda,card" } : {}),
    }),
  });
  const link = data["link"];
  if (typeof link !== "string" || !link.startsWith("https://")) throw new Error("Payment provider returned no checkout link.");
  return link;
}

/** Never trust a redirect or webhook body: always re-read the transaction. */
export async function verifyTransaction(transactionId: string): Promise<VerifiedTransaction> {
  if (!/^\d{1,20}$/.test(transactionId)) throw new Error("Invalid transaction reference.");
  const data = await call(`/transactions/${transactionId}/verify`);
  const customer = (data["customer"] ?? {}) as { email?: unknown };
  return {
    id: String(data["id"] ?? transactionId),
    txRef: String(data["tx_ref"] ?? ""),
    status: String(data["status"] ?? ""),
    amount: Number(data["amount"] ?? 0),
    currency: String(data["currency"] ?? ""),
    email: String(customer.email ?? ""),
  };
}

/** Flutterwave sends your dashboard "secret hash" back in the verif-hash header. */
export function isValidWebhookSignature(header: string | null, secret = process.env["FLW_SECRET_HASH"]): boolean {
  if (!secret || !header) return false;
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  return timingSafeEqual(digest(header), digest(secret));
}
