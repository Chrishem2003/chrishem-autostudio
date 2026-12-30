// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { decidePayment } from "@/lib/billing-policy";
import { isValidWebhookSignature } from "@/lib/flutterwave.server";
import { createState, verifyState } from "@/integrations/google/gmail.server";

const tx = { id: "1", txRef: "as-1", status: "successful", amount: 35000, currency: "UGX", email: "a@b.co" };
const checkout = { txRef: "as-1", userId: "u1", plan: "starter", amount: 35000, currency: "UGX", autoRenew: false, paid: false };

describe("decidePayment", () => {
  test("credits a verified payment that matches its checkout", () => {
    expect(decidePayment(tx, checkout, null)).toMatchObject({ apply: true, userId: "u1", plan: "starter" });
  });
  test("rejects failed, underpaid, wrong-currency and unknown payments", () => {
    expect(decidePayment({ ...tx, status: "failed" }, checkout, null).apply).toBe(false);
    expect(decidePayment({ ...tx, amount: 34999 }, checkout, null).apply).toBe(false);
    expect(decidePayment({ ...tx, currency: "NGN" }, checkout, null).apply).toBe(false);
    expect(decidePayment(tx, null, null).apply).toBe(false);
  });
  test("matches renewal charges only to auto-renew checkouts", () => {
    expect(decidePayment(tx, null, { ...checkout, paid: true }).apply).toBe(false);
    expect(decidePayment(tx, null, { ...checkout, autoRenew: true, paid: true }).apply).toBe(true);
  });
});

describe("webhook signature", () => {
  test("fails closed", () => {
    expect(isValidWebhookSignature("s", "s")).toBe(true);
    expect(isValidWebhookSignature("x", "s")).toBe(false);
    expect(isValidWebhookSignature(null, "s")).toBe(false);
    expect(isValidWebhookSignature("s", "")).toBe(false);
  });
});

describe("Gmail OAuth state", () => {
  test("is bound to the user, expires and cannot be forged", () => {
    Object.assign(process.env, { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", APP_URL: "https://x.test", APP_USER_CONNECTION_KEY_SECRET: "a2V5" });
    const state = createState("user-1", 0);
    expect(verifyState(state, "user-1", 1000)).toBe(true);
    expect(verifyState(state, "user-2", 1000)).toBe(false);
    expect(verifyState(state, "user-1", 11 * 60 * 1000)).toBe(false);
    expect(verifyState(state.replace("user-1", "user-2"), "user-2", 1000)).toBe(false);
  });
});
