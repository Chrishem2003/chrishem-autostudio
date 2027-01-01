import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  normalizeFlutterwaveWebhook,
  normalizePaddleWebhook,
  verifyFlutterwaveWebhookSecret,
  verifyPaddleWebhookSignature,
} from "@/lib/payment-webhook-verification.server";

const MAX_BODY_BYTES = 1_048_576;

type Provider = "paddle" | "flutterwave";
type RpcResult<T> = { data: T | null; error: { message: string; code?: string } | null };

function adminRpc<T>(name: string, args: Record<string, unknown>): Promise<RpcResult<T>> {
  const client = supabaseAdmin as unknown as {
    rpc: (fn: string, parameters: Record<string, unknown>) => Promise<RpcResult<T>>;
  };
  return client.rpc(name, args);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function cleanText(value: unknown, max = 200): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max
    ? value
    : null;
}

function normalizeAllowedFacts(provider: Provider, rawBody: string): {
  providerEventId: string;
  eventType: string;
  providerCreatedAt: string | null;
  payloadSha256: string;
  normalizedData: Record<string, unknown>;
} {
  const envelope = asRecord(JSON.parse(rawBody));
  if (provider === "paddle") {
    const normalized = normalizePaddleWebhook(rawBody);
    const data = asRecord(envelope["data"]);
    const details = asRecord(data["details"]);
    const totals = asRecord(details["totals"]);
    const customData = asRecord(data["custom_data"]);
    const subscription = asRecord(data["subscription"]);
    const facts: Record<string, unknown> = { eventType: normalized.eventType };
    if (normalized.eventType.startsWith("transaction.")) {
      facts["transaction"] = {
        id: cleanText(data["id"], 200),
        merchantReference: cleanText(customData["merchant_reference"], 120),
        amountMinor: cleanText(totals["total"], 32),
        currency: cleanText(data["currency_code"], 3),
        customerId: cleanText(data["customer_id"], 200),
        subscriptionId: cleanText(data["subscription_id"] ?? subscription["id"], 200),
      };
    } else if (normalized.eventType.startsWith("adjustment.")) {
      const totals = asRecord(data["totals"]);
      facts["adjustment"] = {
        id: cleanText(data["id"], 200),
        action: cleanText(data["action"], 40),
        status: cleanText(data["status"], 40),
        transactionId: cleanText(data["transaction_id"], 200),
        subscriptionId: cleanText(data["subscription_id"], 200),
        customerId: cleanText(data["customer_id"], 200),
        amountMinor: cleanText(totals["total"], 32),
        currency: cleanText(data["currency_code"] ?? totals["currency_code"], 3),
      };
    } else if (normalized.eventType.startsWith("subscription.")) {
      const scheduledChange = asRecord(data["scheduled_change"]);
      const billingPeriod = asRecord(data["current_billing_period"]);
      facts["subscription"] = {
        id: cleanText(data["id"], 200),
        customerId: cleanText(data["customer_id"], 200),
        status: cleanText(data["status"], 40),
        scheduledAction: cleanText(scheduledChange["action"], 40),
        effectiveAt: cleanText(scheduledChange["effective_at"], 80),
        periodStartsAt: cleanText(billingPeriod["starts_at"], 80),
        periodEndsAt: cleanText(billingPeriod["ends_at"], 80),
      };
    }
    return { ...normalized, normalizedData: facts };
  }

  const normalized = normalizeFlutterwaveWebhook(rawBody);
  const eventData = asRecord(envelope["data"]);
  const facts: Record<string, unknown> = { eventType: normalized.eventType };
  if (normalized.eventType === "charge.completed") {
    const customer = asRecord(eventData["customer"]);
    facts["transaction"] = {
      id: cleanText(eventData["id"] == null ? null : String(eventData["id"]), 200),
      merchantReference: cleanText(eventData["tx_ref"], 120),
      amount: typeof eventData["amount"] === "number" && Number.isFinite(eventData["amount"])
        ? String(eventData["amount"])
        : null,
      currency: cleanText(eventData["currency"], 3),
      status: cleanText(eventData["status"], 40),
      customerId: cleanText(customer["id"] == null ? null : String(customer["id"]), 200),
    };
  }
  return { ...normalized, normalizedData: facts };
}

export async function receivePaymentWebhook(
  request: Request,
  provider: Provider,
): Promise<Response> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return Response.json({ error: "Webhook body is too large." }, { status: 413 });
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return Response.json({ error: "Webhook body could not be read." }, { status: 400 });
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return Response.json({ error: "Webhook body is too large." }, { status: 413 });
  }

  const verification = provider === "paddle"
    ? verifyPaddleWebhookSignature({
        rawBody,
        signatureHeader: request.headers.get("paddle-signature"),
        secret: process.env["PADDLE_WEBHOOK_SECRET"],
        toleranceSeconds: 300,
      })
    : verifyFlutterwaveWebhookSecret({
        providedHash: request.headers.get("verif-hash"),
        configuredSecret: process.env["FLUTTERWAVE_WEBHOOK_SECRET"],
      });

  if (!verification.valid) {
    const status = verification.reason === "missing_secret" ? 503 : 401;
    return Response.json({ error: "Webhook authentication failed." }, { status });
  }

  let event: ReturnType<typeof normalizeAllowedFacts>;
  try {
    event = normalizeAllowedFacts(provider, rawBody);
  } catch {
    return Response.json({ error: "Webhook event envelope is invalid." }, { status: 400 });
  }

  const workerId = `webhook-${provider}-${randomUUID()}`;
  const claim = await adminRpc<string>("claim_automation_payment_event", {
    p_provider: provider,
    p_provider_event_id: event.providerEventId,
    p_event_type: event.eventType,
    p_provider_created_at: event.providerCreatedAt,
    p_payload_sha256: event.payloadSha256,
    p_worker_id: workerId,
    p_lease_seconds: 120,
  });
  if (claim.error) {
    console.error("[billing webhook] Event claim failed.", { provider, code: claim.error.code });
    return Response.json({ error: "Webhook could not be safely accepted." }, { status: 503 });
  }

  if (claim.data === "duplicate" || claim.data === "in_progress") {
    return Response.json({ accepted: true, duplicate: true }, { status: 200 });
  }
  if (claim.data !== "claimed") {
    return Response.json({ error: "Webhook event could not be claimed." }, { status: 503 });
  }

  const stored = await adminRpc<boolean>("store_automation_payment_event_facts", {
    p_provider: provider,
    p_provider_event_id: event.providerEventId,
    p_worker_id: workerId,
    p_normalized_data: event.normalizedData,
  });
  if (stored.error || stored.data !== true) {
    await adminRpc<boolean>("fail_automation_payment_event", {
      p_provider: provider,
      p_provider_event_id: event.providerEventId,
      p_worker_id: workerId,
      p_error_code: "normalized_facts_store_failed",
    });
    console.error("[billing webhook] Normalized facts could not be stored.", {
      provider,
      code: stored.error?.code,
    });
    return Response.json({ error: "Webhook could not be safely accepted." }, { status: 503 });
  }

  // Deliberately do not complete the inbox event or grant credits here.
  // A separately leased payment worker must reconcile the stored facts against
  // the original checkout intent and authoritative provider status.
  return Response.json({ accepted: true, queued: true }, { status: 202 });
}
