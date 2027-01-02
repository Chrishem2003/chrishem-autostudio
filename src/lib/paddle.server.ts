/** Paddle Billing. Paddle is the merchant of record. Server-only. */
import { createHmac, timingSafeEqual } from "node:crypto";

const api = () => (process.env["PADDLE_ENV"] === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com");

async function call(path: string, body?: unknown) {
  const key = process.env["PADDLE_API_KEY"];
  if (!key) throw new Error("Payments are not set up on this deployment yet.");
  const response = await fetch(`${api()}${path}`, {
    method: body === undefined ? "GET" : "POST",
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await response.json().catch(() => null)) as { data?: Record<string, any> } | null;
  if (!response.ok || !json?.data) throw new Error(`Payment provider request failed (HTTP ${response.status}).`);
  return json.data;
}

/** Returns a transaction id that Paddle.js opens as a checkout. */
export async function createTransaction(priceId: string, userId: string): Promise<string> {
  const data = await call("/transactions", { items: [{ price_id: priceId, quantity: 1 }], custom_data: { user_id: userId } });
  if (typeof data["id"] !== "string") throw new Error("Payment provider returned no checkout.");
  return data["id"];
}

export async function cancelSubscriptionNow(subscriptionId: string) {
  const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
  try {
    await call(`${path}/cancel`, { effective_from: "immediately" });
  } catch (error) {
    // Already cancelled counts as done, or a repeated request would fail for ever.
    if ((await call(path))["status"] !== "canceled") throw error;
  }
}

/** Paddle's hosted page for cancelling, cards and invoices. */
export async function portalUrl(customerId: string): Promise<string> {
  const data = await call(`/customers/${encodeURIComponent(customerId)}/portal-sessions`, {});
  const url = data["urls"]?.general?.overview;
  if (typeof url !== "string" || !url.startsWith("https://")) throw new Error("Could not open the billing portal.");
  return url;
}

/** Header: ts=<unix>;h1=<hex HMAC-SHA256 of "ts:rawBody">; several h1 values appear during key rotation. */
export function isValidPaddleSignature(
  header: string | null,
  rawBody: string,
  secret = process.env["PADDLE_WEBHOOK_SECRET"],
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || !header) return false;
  const parts = header.split(";").map((p) => p.split("=", 2) as [string, string]);
  const ts = parts.find(([k]) => k === "ts")?.[1];
  if (!ts || !(Math.abs(nowSeconds - Number(ts)) <= 300)) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${ts}:${rawBody}`).digest("hex"));
  return parts.some(([k, v]) => {
    const given = Buffer.from(v ?? "");
    return k === "h1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}
