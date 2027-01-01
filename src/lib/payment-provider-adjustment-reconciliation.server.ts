import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type RpcResult<T> = { data: T | null; error: { message: string; code?: string } | null };
type ClaimedEvent = {
  provider_event_id: string;
  event_type: string;
  normalized_data: Record<string, unknown>;
};

function rpc<T>(name: string, args: Record<string, unknown>): Promise<RpcResult<T>> {
  const client = supabaseAdmin as unknown as {
    rpc: (fn: string, parameters: Record<string, unknown>) => Promise<RpcResult<T>>;
  };
  return client.rpc(name, args);
}
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length < 1 || value.length > 200) {
    throw new Error(`invalid_${label}`);
  }
  return value;
}
function allowedAction(value: unknown): string {
  if (["credit", "refund", "chargeback", "chargeback_warning", "chargeback_reverse"].includes(String(value))) {
    return String(value);
  }
  throw new Error("unsupported_adjustment_action");
}
function allowedStatus(value: unknown): string {
  if (["pending_approval", "approved", "rejected", "reversed"].includes(String(value))) {
    return String(value);
  }
  throw new Error("unsupported_adjustment_status");
}
function timestamp(value: unknown): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new Error("invalid_adjustment_timestamp");
  }
  return new Date(value).toISOString();
}

async function fetchPaddleAdjustment(id: string, apiKey: string): Promise<Record<string, unknown>> {
  const response = await fetch(`https://sandbox-api.paddle.com/adjustments/${encodeURIComponent(id)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(response.status >= 500 || response.status === 429
      ? "provider_temporarily_unavailable" : "provider_adjustment_verification_rejected");
  }
  return record(await response.json());
}

async function finish(event: ClaimedEvent, workerId: string, outcome: "processed" | "ignored") {
  const result = await rpc<boolean>("complete_automation_payment_event", {
    p_provider: "paddle", p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId, p_outcome: outcome,
  });
  if (result.error || result.data !== true) throw new Error("adjustment_event_completion_failed");
}
async function fail(event: ClaimedEvent, workerId: string, code: string) {
  await rpc<boolean>("fail_automation_payment_event", {
    p_provider: "paddle", p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId, p_error_code: code.slice(0, 80),
  });
}

/** Verify Paddle's authoritative adjustment before recording billing-risk state. */
export async function processOnePaddleAdjustment(): Promise<Record<string, unknown>> {
  const workerId = `adjustment-worker-${randomUUID()}`;
  const claim = await rpc<ClaimedEvent[]>("claim_next_automation_adjustment_event", {
    p_worker_id: workerId, p_lease_seconds: 120,
  });
  if (claim.error) throw new Error("adjustment_event_claim_failed");
  const event = Array.isArray(claim.data) ? claim.data[0] : undefined;
  if (!event) return { processed: 0, message: "No Paddle adjustment events are ready." };

  try {
    const webhookFacts = record(event.normalized_data["adjustment"]);
    const adjustmentId = requiredText(webhookFacts["id"], "adjustment_id");
    const apiKey = process.env["PADDLE_API_KEY"];
    if (!apiKey || !apiKey.startsWith("pdl_sdbx_apikey_")) {
      throw new Error("sandbox_provider_credentials_missing");
    }

    const payload = await fetchPaddleAdjustment(adjustmentId, apiKey);
    const data = record(payload["data"]);
    const totals = record(data["totals"]);
    const id = requiredText(data["id"], "provider_adjustment_id");
    const transactionId = requiredText(data["transaction_id"], "transaction_id");
    const customerId = requiredText(data["customer_id"], "customer_id");
    const action = allowedAction(data["action"]);
    const status = allowedStatus(data["status"]);
    const amountMinor = requiredText(totals["total"], "adjustment_total");
    if (!/^\\d+$/.test(amountMinor) || !Number.isSafeInteger(Number(amountMinor))) {
      throw new Error("invalid_adjustment_amount_minor");
    }
    const currency = requiredText(data["currency_code"] ?? totals["currency_code"], "currency");
    const occurredAt = timestamp(event.normalized_data["eventType"] ? data["updated_at"] ?? data["created_at"] : null);
    const subscriptionId = data["subscription_id"] == null ? null : requiredText(data["subscription_id"], "subscription_id");

    if (id !== adjustmentId
        || transactionId !== webhookFacts["transactionId"]
        || customerId !== webhookFacts["customerId"]
        || (subscriptionId ?? "") !== (webhookFacts["subscriptionId"] ?? "")
        || action !== webhookFacts["action"]
        || status !== webhookFacts["status"]
        || amountMinor !== webhookFacts["amountMinor"]
        || currency !== webhookFacts["currency"]) {
      throw new Error("authoritative_adjustment_mismatch");
    }

    const applied = await rpc<boolean>("apply_verified_automation_adjustment", {
      p_provider_event_id: event.provider_event_id,
      p_worker_id: workerId,
      p_adjustment_id: id,
      p_transaction_id: transactionId,
      p_subscription_id: subscriptionId,
      p_customer_id: customerId,
      p_action: action,
      p_status: status,
      p_amount_minor: Number(amountMinor),
      p_currency: currency,
      p_occurred_at: occurredAt,
    });
    if (applied.error) throw new Error("adjustment_application_failed");
    if (applied.data !== true) {
      return { processed: 1, outcome: "ignored_or_lease_lost", provider: "paddle" };
    }
    return { processed: 1, outcome: "verified_adjustment_recorded", action, status };
  } catch (error) {
    const message = error instanceof Error ? error.message : "adjustment_worker_error";
    await fail(event, workerId, message.replace(/[^a-zA-Z0-9_-]/g, "_"));
    console.error("[adjustment worker] Paddle adjustment verification failed safely.", {
      eventType: event.event_type,
      errorCode: message.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80),
    });
    return { processed: 1, outcome: "retryable_failure" };
  }
}
