import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type SubscriptionStatus = "trialing" | "active" | "past_due" | "paused" | "canceled";
type RpcError = { message: string; code?: string };
type RpcResult<T> = { data: T | null; error: RpcError | null };
type ClaimedSubscriptionEvent = {
  provider: "paddle";
  provider_event_id: string;
  event_type: string;
  provider_created_at: string | null;
  normalized_data: Record<string, unknown>;
  provider_subscription_id: string;
  provider_customer_id: string | null;
  plan_code: "creator" | "pro" | "business" | "enterprise" | null;
  current_period_started_at: string | null;
  current_period_ends_at: string | null;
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

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 200) {
    throw new Error(`Invalid ${label}.`);
  }
  return value;
}

function timestamp(value: unknown, label: string): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error(`Invalid ${label}.`);
  }
  return new Date(value).toISOString();
}

function subscriptionStatus(value: unknown): SubscriptionStatus {
  if (value === "trialing" || value === "active" || value === "past_due"
      || value === "paused" || value === "canceled") return value;
  throw new Error("unsupported_provider_subscription_status");
}

async function fetchPaddleSubscription(id: string, apiKey: string): Promise<Record<string, unknown>> {
  const response = await fetch(
    `https://sandbox-api.paddle.com/subscriptions/${encodeURIComponent(id)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) {
    throw new Error(response.status >= 500 || response.status === 429
      ? "provider_temporarily_unavailable"
      : "provider_subscription_verification_rejected");
  }
  return record(await response.json());
}

async function finishEvent(
  event: ClaimedSubscriptionEvent,
  workerId: string,
  outcome: "processed" | "ignored",
): Promise<void> {
  const result = await adminRpc<boolean>("complete_automation_payment_event", {
    p_provider: event.provider,
    p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId,
    p_outcome: outcome,
  });
  if (result.error || result.data !== true) throw new Error("subscription_event_completion_failed");
}

async function failEvent(
  event: ClaimedSubscriptionEvent,
  workerId: string,
  errorCode: string,
): Promise<void> {
  await adminRpc<boolean>("fail_automation_payment_event", {
    p_provider: event.provider,
    p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId,
    p_error_code: errorCode.slice(0, 80),
  });
}

/**
 * Process one Paddle lifecycle notification. The notification is only a wake-up
 * signal: status, customer and billing dates are re-read from Paddle sandbox.
 * This worker never grants credits or processes renewal invoices.
 */
export async function processOneSubscriptionLifecycleEvent(): Promise<Record<string, unknown>> {
  const workerId = `subscription-worker-${randomUUID()}`;
  const claim = await adminRpc<ClaimedSubscriptionEvent[]>(
    "claim_next_automation_subscription_event",
    { p_worker_id: workerId, p_lease_seconds: 120 },
  );
  if (claim.error) throw new Error("subscription_event_claim_failed");
  const event = Array.isArray(claim.data) ? claim.data[0] : undefined;
  if (!event) return { processed: 0, message: "No eligible subscription lifecycle events are ready." };

  try {
    if (!event.plan_code || !event.current_period_started_at || !event.current_period_ends_at) {
      await finishEvent(event, workerId, "ignored");
      return { processed: 1, outcome: "ignored", reason: "subscription_not_linked_to_verified_checkout" };
    }

    const apiKey = process.env["PADDLE_API_KEY"];
    if (!apiKey || !apiKey.startsWith("pdl_sdbx_apikey_")) {
      throw new Error("sandbox_provider_credentials_missing");
    }

    const payload = await fetchPaddleSubscription(event.provider_subscription_id, apiKey);
    const data = record(payload["data"]);
    const subscriptionId = text(data["id"], "Paddle subscription ID");
    const customerId = text(data["customer_id"], "Paddle customer ID");
    if (subscriptionId !== event.provider_subscription_id) {
      await finishEvent(event, workerId, "ignored");
      return { processed: 1, outcome: "ignored", reason: "provider_subscription_id_mismatch" };
    }
    if (event.provider_customer_id && customerId !== event.provider_customer_id) {
      await finishEvent(event, workerId, "ignored");
      return { processed: 1, outcome: "ignored", reason: "provider_customer_mapping_mismatch" };
    }

    const status = subscriptionStatus(data["status"]);
    const period = record(data["current_billing_period"]);
    const periodStart = period["starts_at"] == null
      ? timestamp(event.current_period_started_at, "stored billing period start")
      : timestamp(period["starts_at"], "Paddle billing period start");
    const periodEnd = period["ends_at"] == null
      ? timestamp(event.current_period_ends_at, "stored billing period end")
      : timestamp(period["ends_at"], "Paddle billing period end");
    if (Date.parse(periodEnd) <= Date.parse(periodStart)) {
      throw new Error("provider_billing_period_invalid");
    }

    const scheduledChange = record(data["scheduled_change"]);
    const action = scheduledChange["action"];
    if (action !== undefined && action !== "cancel" && action !== "pause" && action !== "resume") {
      throw new Error("unsupported_provider_scheduled_change");
    }
    const scheduledChangeAt = scheduledChange["effective_at"] == null
      ? null
      : timestamp(scheduledChange["effective_at"], "Paddle scheduled change time");
    const occurredAt = timestamp(event.provider_created_at, "Paddle event timestamp");

    const applied = await adminRpc<boolean>("apply_automation_provider_subscription_event", {
      p_provider: "paddle",
      p_provider_event_id: event.provider_event_id,
      p_worker_id: workerId,
      p_provider_subscription_id: subscriptionId,
      p_status: status,
      p_plan_code: event.plan_code,
      p_current_period_started_at: periodStart,
      p_current_period_ends_at: periodEnd,
      p_cancel_at_period_end: action === "cancel" && scheduledChangeAt !== null,
      p_scheduled_change_at: scheduledChangeAt,
      p_occurred_at: occurredAt,
      p_provider_customer_id: customerId,
    });

    if (!applied.error && applied.data === true) {
      return { processed: 1, outcome: "subscription_state_synchronized", provider: "paddle" };
    }
    if (!applied.error && applied.data === false) {
      return { processed: 1, outcome: "lease_lost_or_stale", provider: "paddle" };
    }

    const code = applied.error?.code ?? "subscription_state_apply_failed";
    if (code === "22023" || code === "P0002" || code === "23505") {
      await finishEvent(event, workerId, "ignored");
      return { processed: 1, outcome: "ignored", provider: "paddle", reason: code };
    }
    await failEvent(event, workerId, "subscription_state_apply_failed");
    return { processed: 1, outcome: "retryable_failure", provider: "paddle" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "subscription_worker_error";
    await failEvent(event, workerId, message.replace(/[^a-zA-Z0-9_-]/g, "_"));
    console.error("[subscription worker] Provider state reconciliation failed safely.", {
      provider: "paddle",
      eventType: event.event_type,
      errorCode: message.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80),
    });
    return { processed: 1, outcome: "retryable_failure", provider: "paddle" };
  }
}
