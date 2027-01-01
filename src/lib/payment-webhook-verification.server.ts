import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type WebhookVerification =
  | { valid: true }
  | { valid: false; reason: "missing_signature" | "malformed_signature" | "timestamp_outside_tolerance" | "signature_mismatch" | "missing_secret" | "body_too_large" };

const MAX_WEBHOOK_BODY_BYTES = 1_048_576;
const MAX_SIGNATURE_HEADER_LENGTH = 4_096;

function safeEqualText(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Verify Paddle's Paddle-Signature against the exact, unmodified request body.
 * Paddle's SDK default timestamp tolerance is five seconds; callers may pass
 * a different explicit tolerance only when their deployment requires it.
 */
export function verifyPaddleWebhookSignature(input: {
  rawBody: string;
  signatureHeader: string | null;
  secret: string | null | undefined;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): WebhookVerification {
  if (!input.secret) return { valid: false, reason: "missing_secret" };
  if (!input.signatureHeader) return { valid: false, reason: "missing_signature" };
  if (Buffer.byteLength(input.rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    return { valid: false, reason: "body_too_large" };
  }
  if (input.signatureHeader.length > MAX_SIGNATURE_HEADER_LENGTH) {
    return { valid: false, reason: "malformed_signature" };
  }

  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const part of input.signatureHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) return { valid: false, reason: "malformed_signature" };
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === "ts") {
      if (timestamp !== undefined) return { valid: false, reason: "malformed_signature" };
      timestamp = value;
    } else if (key === "h1" && /^[a-f0-9]{64}$/i.test(value)) {
      signatures.push(value.toLowerCase());
    }
  }

  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || signatures.length === 0) {
    return { valid: false, reason: "malformed_signature" };
  }
  const timestampSeconds = Number(timestamp);
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = input.toleranceSeconds ?? 5;
  if (!Number.isSafeInteger(timestampSeconds) || !Number.isFinite(nowSeconds)
      || !Number.isSafeInteger(tolerance) || tolerance < 0 || tolerance > 900
      || Math.abs(nowSeconds - timestampSeconds) > tolerance) {
    return { valid: false, reason: "timestamp_outside_tolerance" };
  }

  const expected = createHmac("sha256", input.secret)
    .update(timestamp + ":" + input.rawBody, "utf8")
    .digest("hex");
  return signatures.some((signature) => safeEqualText(signature, expected))
    ? { valid: true }
    : { valid: false, reason: "signature_mismatch" };
}

/**
 * Flutterwave sends the configured secret hash in the verif-hash header.
 * This is a shared-secret comparison, not a cryptographic signature over the
 * request body. Keep the secret server-only and rotate it if exposed.
 */
export function verifyFlutterwaveWebhookSecret(input: {
  providedHash: string | null;
  configuredSecret: string | null | undefined;
}): WebhookVerification {
  if (!input.configuredSecret) return { valid: false, reason: "missing_secret" };
  if (!input.providedHash) return { valid: false, reason: "missing_signature" };
  if (input.providedHash.length > MAX_SIGNATURE_HEADER_LENGTH) {
    return { valid: false, reason: "malformed_signature" };
  }
  return safeEqualText(input.providedHash, input.configuredSecret)
    ? { valid: true }
    : { valid: false, reason: "signature_mismatch" };
}

export interface NormalizedPaymentWebhookEvent {
  provider: "paddle" | "flutterwave";
  providerEventId: string;
  eventType: string;
  providerCreatedAt: string | null;
  payloadSha256: string;
}

function payloadFingerprint(rawBody: string): string {
  return createHash("sha256").update(rawBody, "utf8").digest("hex");
}

/** Parse only the minimal envelope after signature verification has succeeded. */
export function normalizePaddleWebhook(rawBody: string): NormalizedPaymentWebhookEvent {
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    throw new Error("Webhook body exceeds the supported size.");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new Error("Webhook body is not valid JSON.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Webhook envelope is invalid.");
  }
  const event = payload as Record<string, unknown>;
  if (typeof event['event_id'] !== "string" || !/^evt_[A-Za-z0-9_-]{1,180}$/.test(event['event_id'])
      || typeof event['event_type'] !== "string" || !/^[a-z][a-z0-9_.]{1,158}$/.test(event['event_type'])) {
    throw new Error("Webhook event identity is invalid.");
  }
  const occurredAt = typeof event['occurred_at'] === "string" && Number.isFinite(Date.parse(event['occurred_at']))
    ? new Date(event['occurred_at']).toISOString()
    : null;
  if (!occurredAt) throw new Error("Webhook event timestamp is invalid.");
  return {
    provider: "paddle",
    providerEventId: event['event_id'],
    eventType: event['event_type'],
    providerCreatedAt: occurredAt,
    payloadSha256: payloadFingerprint(rawBody),
  };
}

/**
 * Normalize Flutterwave's event envelope. Event IDs are synthesized from the
 * event name, transaction ID and status because the webhook envelope does not
 * expose a universal event_id field. The payload fingerprint detects conflicting
 * re-use of that derived identity.
 */
export function normalizeFlutterwaveWebhook(rawBody: string): NormalizedPaymentWebhookEvent {
  if (Buffer.byteLength(rawBody, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    throw new Error("Webhook body exceeds the supported size.");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new Error("Webhook body is not valid JSON.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Webhook envelope is invalid.");
  }
  const event = payload as Record<string, unknown>;
  const data = event['data'];
  if (typeof event['event'] !== "string" || !/^[a-z][a-z0-9_.]{1,158}$/.test(event['event'])
      || !data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Webhook event envelope is invalid.");
  }
  const transaction = data as Record<string, unknown>;
  const transactionId = String(transaction['id'] ?? "");
  const status = typeof transaction['status'] === "string" ? transaction['status'] : "";
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(transactionId)
      || !/^[a-z][a-z0-9_-]{0,39}$/i.test(status)) {
    throw new Error("Webhook transaction identity is invalid.");
  }
  return {
    provider: "flutterwave",
    providerEventId: `${event['event']}:${transactionId}:${status.toLowerCase()}`,
    eventType: event['event'],
    providerCreatedAt: null,
    payloadSha256: payloadFingerprint(rawBody),
  };
}

export interface PesapalIpnNotice {
  trackingId: string;
  merchantReference: string;
  notificationType: "IPNCHANGE" | "RECURRING";
  requiresAuthoritativeStatusLookup: true;
}

/**
 * Pesapal IPNs are only change notifications: they do not contain the payment
 * result. This parser intentionally never marks a payment successful. The
 * caller must fetch transaction status from Pesapal and validate amount,
 * currency, merchant reference and final status before granting entitlements.
 */
export function normalizePesapalIpn(input: URLSearchParams | Record<string, unknown>): PesapalIpnNotice {
  const read = (key: string): unknown => input instanceof URLSearchParams
    ? input.get(key)
    : input[key];
  const trackingId = read("OrderTrackingId");
  const merchantReference = read("OrderMerchantReference");
  const notificationType = read("OrderNotificationType");
  if (typeof trackingId !== "string" || !/^[A-Za-z0-9-]{8,120}$/.test(trackingId)
      || typeof merchantReference !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(merchantReference)
      || (notificationType !== "IPNCHANGE" && notificationType !== "RECURRING")) {
    throw new Error("Pesapal IPN notice is invalid.");
  }
  return {
    trackingId,
    merchantReference,
    notificationType,
    requiresAuthoritativeStatusLookup: true,
  };
}
