// @ts-nocheck -- Bun's test runner supplies test types at runtime.
import { createHmac } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  normalizeFlutterwaveWebhook,
  normalizePaddleWebhook,
  normalizePesapalIpn,
  verifyFlutterwaveWebhookSecret,
  verifyPaddleWebhookSignature,
} from "@/lib/payment-webhook-verification.server";

describe("payment webhook verification", () => {
  test("verifies Paddle signature over exact raw body", () => {
    const rawBody = '{"event_id":"evt_123","event_type":"subscription.updated","occurred_at":"2027-01-01T10:00:00Z"}';
    const timestamp = "1735725600";
    const secret = "paddle-test-secret";
    const signature = createHmac("sha256", secret).update(timestamp + ":" + rawBody).digest("hex");
    expect(verifyPaddleWebhookSignature({
      rawBody, signatureHeader: `ts=${timestamp};h1=${signature}`, secret,
      nowSeconds: Number(timestamp), toleranceSeconds: 5,
    })).toEqual({ valid: true });
  });

  test("accepts rotated Paddle signatures and rejects stale timestamps", () => {
    const rawBody = '{"ok":true}';
    const timestamp = "1735725600";
    const secret = "rotated-secret";
    const signature = createHmac("sha256", secret).update(timestamp + ":" + rawBody).digest("hex");
    expect(verifyPaddleWebhookSignature({
      rawBody, signatureHeader: `ts=${timestamp};h1=${"0".repeat(64)};h1=${signature}`,
      secret, nowSeconds: Number(timestamp), toleranceSeconds: 5,
    })).toEqual({ valid: true });
    expect(verifyPaddleWebhookSignature({
      rawBody, signatureHeader: `ts=${timestamp};h1=${signature}`,
      secret, nowSeconds: Number(timestamp) + 6, toleranceSeconds: 5,
    })).toEqual({ valid: false, reason: "timestamp_outside_tolerance" });
  });

  test("rejects altered body, missing secrets and malformed headers", () => {
    const rawBody = '{"ok":true}';
    const timestamp = "1735725600";
    const signature = createHmac("sha256", "secret").update(timestamp + ":" + rawBody).digest("hex");
    expect(verifyPaddleWebhookSignature({
      rawBody: '{"ok":false}', signatureHeader: `ts=${timestamp};h1=${signature}`,
      secret: "secret", nowSeconds: Number(timestamp),
    })).toEqual({ valid: false, reason: "signature_mismatch" });
    expect(verifyPaddleWebhookSignature({
      rawBody, signatureHeader: `ts=${timestamp};h1=${signature}`, secret: "",
    })).toEqual({ valid: false, reason: "missing_secret" });
    expect(verifyPaddleWebhookSignature({
      rawBody, signatureHeader: "ts=abc;h1=bad", secret: "secret",
    })).toEqual({ valid: false, reason: "malformed_signature" });
  });

  test("compares Flutterwave verif-hash without accepting absent or wrong secrets", () => {
    expect(verifyFlutterwaveWebhookSecret({
      providedHash: "configured-random-secret", configuredSecret: "configured-random-secret",
    })).toEqual({ valid: true });
    expect(verifyFlutterwaveWebhookSecret({
      providedHash: "wrong", configuredSecret: "configured-random-secret",
    })).toEqual({ valid: false, reason: "signature_mismatch" });
    expect(verifyFlutterwaveWebhookSecret({
      providedHash: null, configuredSecret: "configured-random-secret",
    })).toEqual({ valid: false, reason: "missing_signature" });
  });

  test("normalizes Paddle events and fingerprints exact raw body", () => {
    const rawBody = '{"event_id":"evt_123","event_type":"subscription.updated","occurred_at":"2027-01-01T10:00:00Z"}';
    const normalized = normalizePaddleWebhook(rawBody);
    expect(normalized.providerEventId).toBe("evt_123");
    expect(normalized.eventType).toBe("subscription.updated");
    expect(normalized.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(() => normalizePaddleWebhook('{"event_id":"bad"}')).toThrow();
  });

  test("normalizes Flutterwave event using event, transaction ID and status", () => {
    const normalized = normalizeFlutterwaveWebhook(
      '{"event":"charge.completed","data":{"id":12345,"status":"successful"}}',
    );
    expect(normalized.providerEventId).toBe("charge.completed:12345:successful");
    expect(normalized.provider).toBe("flutterwave");
  });

  test("Pesapal IPN is only a status lookup hint, never proof of payment", () => {
    const notice = normalizePesapalIpn(new URLSearchParams({
      OrderTrackingId: "b945e4af-80a5-4ec1-8706-e03f8332fb04",
      OrderMerchantReference: "ORDER-1001",
      OrderNotificationType: "IPNCHANGE",
    }));
    expect(notice.requiresAuthoritativeStatusLookup).toBe(true);
    expect(() => normalizePesapalIpn({
      OrderTrackingId: "bad", OrderMerchantReference: "ORDER-1001",
      OrderNotificationType: "IPNCHANGE",
    })).toThrow();
  });
});
