import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type RpcError = { message: string; code?: string };
type RpcResult<T> = { data: T | null; error: RpcError | null };
type ClaimedRenewal = {
  provider_event_id: string;
  provider_transaction_id: string | null;
  provider_subscription_id: string | null;
  provider_customer_id: string | null;
  plan_code: "creator" | "pro" | "business" | "enterprise" | null;
  billing_amount_minor: number | null;
  billing_currency: string | null;
  included_credits: number | null;
  subscription_period_started_at: string | null;
  subscription_period_ends_at: string | null;
  normalized_data: Record<string, unknown>;
};

function adminRpc<T>(name: string, args: Record<string, unknown>): Promise<RpcResult<T>> {
  const client = supabaseAdmin as unknown as {
    rpc: (fn: string, parameters: Record<string, unknown>) => Promise<RpcResult<T>>;
  };
  return client.rpc(name, args);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 200) {
    throw new Error(`invalid_${label}`);
  }
  return value;
}

function isoTimestamp(value: unknown, label: string): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error(`invalid_${label}`);
  }
  return new Date(value).toISOString();
}

function integerMinorUnits(value: unknown, label: string): number {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new Error(`invalid_${label}`);
  }
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(`invalid_${label}`);
  return amount;
}

async function fetchPaddleTransaction(id: string, apiKey: string): Promise<Record<string, unknown>> {
  const response = await fetch(
    `https://sandbox-api.paddle.com/transactions/${encodeURIComponent(id)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) {
    throw new Error(response.status >= 500 || response.status === 429
      ? "provider_temporarily_unavailable"
      : "provider_transaction_verification_rejected");
  }
  return record(await response.json());
}

async function completeIgnored(event: ClaimedRenewal, workerId: string): Promise<void> {
  const result = await adminRpc<boolean>("complete_automation_payment_event", {
    p_provider: "paddle",
    p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId,
    p_outcome: "ignored",
  });
  if (result.error || result.data !== true) throw new Error("renewal_event_completion_failed");
}

async function fail(event: ClaimedRenewal, workerId: string, code: string): Promise<void> {
  await adminRpc<boolean>("fail_automation_payment_event", {
    p_provider: "paddle",
    p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId,
    p_error_code: code.slice(0, 80),
  });
}

/**
 * Paddle's transaction.completed notification is only a wake-up signal.
 * The sandbox transaction API is authoritative. Only a completed recurring
 * transaction matching the verified subscription contract can extend access
 * or grant the next period's credits.
 */
export async function processOnePaddleRenewal(): Promise<Record<string, unknown>> {
  const workerId = `renewal-worker-${randomUUID()}`;
  const claim = await adminRpc<ClaimedRenewal[]>("claim_next_automation_renewal_event", {
    p_worker_id: workerId,
    p_lease_seconds: 120,
  });
  if (claim.error) throw new Error("renewal_event_claim_failed");
  const event = Array.isArray(claim.data) ? claim.data[0] : undefined;
  if (!event) return { processed: 0, message: "No eligible Paddle renewal events are ready." };

  try {
    if (!event.provider_transaction_id || !event.provider_subscription_id
        || !event.provider_customer_id || !event.plan_code
        || !event.billing_amount_minor || !event.billing_currency
        || !event.included_credits) {
      await completeIgnored(event, workerId);
      return { processed: 1, outcome: "ignored", reason: "renewal_subscription_contract_unmapped" };
    }

    const apiKey = process.env["PADDLE_API_KEY"];
    if (!apiKey || !apiKey.startsWith("pdl_sdbx_apikey_")) {
      throw new Error("sandbox_provider_credentials_missing");
    }

    const response = await fetchPaddleTransaction(event.provider_transaction_id, apiKey);
    const data = record(response["data"]);
    const transactionId = requiredText(data["id"], "transaction_id");
    const subscriptionId = requiredText(data["subscription_id"], "subscription_id");
    const customerId = requiredText(data["customer_id"], "customer_id");
    if (transactionId !== event.provider_transaction_id
        || subscriptionId !== event.provider_subscription_id
        || customerId !== event.provider_customer_id) {
      await completeIgnored(event, workerId);
      return { processed: 1, outcome: "ignored", reason: "renewal_provider_identity_mismatch" };
    }

    if (data["status"] !== "completed" || data["origin"] !== "subscription_recurring") {
      await completeIgnored(event, workerId);
      return { processed: 1, outcome: "ignored", reason: "transaction_not_a_completed_recurring_charge" };
    }

    const currency = requiredText(data["currency_code"], "currency");
    const details = record(data["details"]);
    const totals = record(details["totals"]);
    const amountMinor = integerMinorUnits(totals["total"], "amount_minor");
    if (currency !== event.billing_currency || amountMinor !== event.billing_amount_minor) {
      await completeIgnored(event, workerId);
      return { processed: 1, outcome: "ignored", reason: "renewal_amount_or_currency_mismatch" };
    }

    const period = record(data["billing_period"]);
    const periodStart = isoTimestamp(period["starts_at"], "billing_period_start");
    const periodEnd = isoTimestamp(period["ends_at"], "billing_period_end");
    if (!event.subscription_period_started_at || !event.subscription_period_ends_at
        || Date.parse(periodStart) < Date.parse(isoTimestamp(event.subscription_period_started_at, "mapped_period_start"))
        || Date.parse(periodEnd) < Date.parse(isoTimestamp(event.subscription_period_ends_at, "mapped_period_end"))
        || Date.parse(periodEnd) <= Date.parse(periodStart)) {
      await completeIgnored(event, workerId);
      return { processed: 1, outcome: "ignored", reason: "renewal_period_is_stale_or_does_not_advance_subscription" };
    }

    const applied = await adminRpc<boolean>("apply_verified_automation_renewal", {
      p_provider_event_id: event.provider_event_id,
      p_worker_id: workerId,
      p_provider_transaction_id: transactionId,
      p_provider_subscription_id: subscriptionId,
      p_provider_customer_id: customerId,
      p_amount_minor: amountMinor,
      p_currency: currency,
      p_period_started_at: periodStart,
      p_period_ends_at: periodEnd,
    });
    if (!applied.error && applied.data === true) {
      return { processed: 1, outcome: "renewal_applied", provider: "paddle" };
    }
    if (!applied.error && applied.data === false) {
      return { processed: 1, outcome: "lease_lost", provider: "paddle" };
    }

    const code = applied.error?.code ?? "renewal_apply_failed";
    if (code === "22023" || code === "P0002" || code === "23505") {
      await completeIgnored(event, workerId);
      return { processed: 1, outcome: "ignored", provider: "paddle", reason: code };
    }
    await fail(event, workerId, "renewal_apply_failed");
    return { processed: 1, outcome: "retryable_failure", provider: "paddle" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "renewal_worker_error";
    await fail(event, workerId, message.replace(/[^a-zA-Z0-9_-]/g, "_"));
    console.error("[renewal worker] Paddle renewal reconciliation failed safely.", {
      eventType: "transaction.completed",
      errorCode: message.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80),
    });
    return { processed: 1, outcome: "retryable_failure", provider: "paddle" };
  }
}
