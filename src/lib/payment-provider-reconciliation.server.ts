import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type Provider = "paddle" | "flutterwave";
type RpcError = { message: string; code?: string };
type RpcResult<T> = { data: T | null; error: RpcError | null };
type ClaimedEvent = {
  provider: Provider;
  provider_event_id: string;
  event_type: string;
  provider_created_at: string | null;
  payload_sha256: string;
  normalized_data: Record<string, unknown>;
  attempt_count: number;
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
    throw new Error(`Missing or invalid ${label}.`);
  }
  return value;
}

function minorUnitDigits(currency: string): number {
  if (!Intl.supportedValuesOf("currency").includes(currency)) {
    throw new Error("Provider returned an unsupported currency.");
  }
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    throw new Error("Provider returned an unsupported currency.");
  }
}

/** Convert a provider's major-unit decimal into exact integer minor units. */
export function amountToMinorUnits(amount: unknown, currency: string): number {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Invalid currency code.");
  const digits = minorUnitDigits(currency);
  const roundedNumber = typeof amount === "number" && Number.isFinite(amount)
    ? Number(amount.toFixed(digits))
    : null;
  if (typeof amount === "number" && (roundedNumber === null || Math.abs(amount - roundedNumber) > 1e-9)) {
    throw new Error("Provider amount exceeds the currency's supported precision.");
  }
  const source = typeof amount === "number" && roundedNumber !== null
    ? amount.toFixed(digits)
    : typeof amount === "string" ? amount : "";
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(source)) {
    throw new Error("Provider returned an invalid payment amount.");
  }
  const [whole = "", fraction = ""] = source.split(".");
  if (fraction.length > digits && /[^0]/.test(fraction.slice(digits))) {
    throw new Error("Provider amount has unsupported fractional precision.");
  }
  const minor = Number(whole) * (10 ** digits)
    + Number((fraction.slice(0, digits) + "0".repeat(digits)).slice(0, digits) || "0");
  if (!Number.isSafeInteger(minor) || minor <= 0) {
    throw new Error("Provider amount is outside the supported range.");
  }
  return minor;
}

async function fetchJson(url: string, apiKey: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(response.status >= 500 || response.status === 429
      ? "provider_temporarily_unavailable"
      : "provider_verification_rejected");
  }
  const payload: unknown = await response.json();
  return record(payload);
}

async function reconcilePaddle(event: ClaimedEvent) {
  const facts = record(event.normalized_data["transaction"]);
  const transactionId = requiredText(facts["id"], "Paddle transaction ID");
  const apiKey = process.env["PADDLE_API_KEY"];
  if (!apiKey || !apiKey.startsWith("pdl_sdbx_apikey_")) {
    throw new Error("sandbox_provider_credentials_missing");
  }
  const payload = await fetchJson(
    `https://sandbox-api.paddle.com/transactions/${encodeURIComponent(transactionId)}`,
    apiKey,
  );
  const data = record(payload["data"]);
  const totals = record(record(data["details"])["totals"]);
  const customData = record(data["custom_data"]);
  const merchantReference = requiredText(customData["merchant_reference"], "Paddle merchant reference");
  const currency = requiredText(data["currency_code"], "Paddle currency");
  if (data["status"] !== "completed") return null;
  return {
    merchantReference,
    transactionId: requiredText(data["id"], "Paddle transaction ID"),
    amountMinor: amountToMinorUnits(totals["total"], currency),
    currency,
    customerId: typeof data["customer_id"] === "string" ? data["customer_id"] : null,
    subscriptionId: typeof data["subscription_id"] === "string" ? data["subscription_id"] : null,
  };
}

async function reconcileFlutterwave(event: ClaimedEvent) {
  const facts = record(event.normalized_data["transaction"]);
  const transactionId = requiredText(facts["id"], "Flutterwave transaction ID");
  const apiKey = process.env["FLUTTERWAVE_SECRET_KEY"];
  if (!apiKey || !apiKey.startsWith("FLWSECK_TEST-")) {
    throw new Error("sandbox_provider_credentials_missing");
  }
  const payload = await fetchJson(
    `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(transactionId)}/verify`,
    apiKey,
  );
  const data = record(payload["data"]);
  if (payload["status"] !== "success" || data["status"] !== "successful") return null;
  const currency = requiredText(data["currency"], "Flutterwave currency");
  const customer = record(data["customer"]);
  return {
    merchantReference: requiredText(data["tx_ref"], "Flutterwave merchant reference"),
    transactionId: String(data["id"] ?? ""),
    amountMinor: amountToMinorUnits(data["amount"], currency),
    currency,
    customerId: customer["id"] == null ? null : String(customer["id"]),
    subscriptionId: null,
  };
}

async function completeEvent(event: ClaimedEvent, workerId: string, outcome: "processed" | "ignored") {
  const result = await adminRpc<boolean>("complete_automation_payment_event", {
    p_provider: event.provider,
    p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId,
    p_outcome: outcome,
  });
  if (result.error || result.data !== true) throw new Error("payment_event_completion_failed");
}

async function failEvent(event: ClaimedEvent, workerId: string, code: string) {
  await adminRpc<boolean>("fail_automation_payment_event", {
    p_provider: event.provider,
    p_provider_event_id: event.provider_event_id,
    p_worker_id: workerId,
    p_error_code: code.slice(0, 80),
  });
}

/** Process at most one verified payment-success event. Never accepts webhook data as proof of settlement. */
export async function processOnePaymentEvent(): Promise<Record<string, unknown>> {
  const workerId = `payment-worker-${randomUUID()}`;
  const claim = await adminRpc<ClaimedEvent[]>("claim_next_automation_payment_event", {
    p_worker_id: workerId,
    p_lease_seconds: 120,
  });
  if (claim.error) throw new Error("payment_event_claim_failed");
  const event = Array.isArray(claim.data) ? claim.data[0] : undefined;
  if (!event) return { processed: 0, message: "No eligible payment-success events are ready." };

  try {
    const payment = event.provider === "paddle"
      ? await reconcilePaddle(event)
      : await reconcileFlutterwave(event);
    if (!payment) {
      await completeEvent(event, workerId, "ignored");
      return { processed: 1, outcome: "ignored", provider: event.provider };
    }

    const applied = await adminRpc<boolean>("apply_verified_automation_payment", {
      p_provider: event.provider,
      p_provider_event_id: event.provider_event_id,
      p_worker_id: workerId,
      p_merchant_reference: payment.merchantReference,
      p_provider_transaction_id: payment.transactionId,
      p_amount_minor: payment.amountMinor,
      p_currency: payment.currency,
      p_provider_customer_id: payment.customerId,
      p_provider_subscription_id: payment.subscriptionId,
    });
    if (!applied.error && applied.data === true) {
      return { processed: 1, outcome: "payment_applied", provider: event.provider };
    }

    const code = applied.error?.code ?? "payment_apply_failed";
    if (code === "22023" || code === "P0002" || code === "23505") {
      await completeEvent(event, workerId, "ignored");
      console.error("[billing worker] Definitive payment mismatch ignored.", {
        provider: event.provider,
        eventType: event.event_type,
        code,
      });
      return { processed: 1, outcome: "ignored", provider: event.provider };
    }
    await failEvent(event, workerId, "payment_apply_failed");
    return { processed: 1, outcome: "retryable_failure", provider: event.provider };
  } catch (error) {
    const message = error instanceof Error ? error.message : "payment_worker_error";
    await failEvent(event, workerId, message.replace(/[^a-zA-Z0-9_-]/g, "_"));
    console.error("[billing worker] Provider reconciliation failed safely.", {
      provider: event.provider,
      eventType: event.event_type,
      errorCode: message.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80),
    });
    return { processed: 1, outcome: "retryable_failure", provider: event.provider };
  }
}
