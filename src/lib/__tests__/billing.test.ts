// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { createHmac } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { creditsFor, inputTokenCeiling } from "@/lib/ai-credits";
import { readPaddleEvent } from "@/lib/paddle-event";
import { isValidPaddleSignature } from "@/lib/paddle.server";
import { createState, verifyState } from "@/integrations/google/gmail.server";

const rates = { inputUsdPerMTok: 0.25, outputUsdPerMTok: 1.5, markup: 3 };

describe("AI credits", () => {
  test("charge the marked-up provider cost, rounded up", () => {
    // 2000 in + 600 out = $0.0014 at cost, $0.0042 sold = 5 credits
    expect(creditsFor(rates, 2000, 600)).toBe(5);
    expect(creditsFor(rates, 1, 1)).toBe(1);
  });
  test("the input estimate counts bytes, so it cannot be too low", () => {
    expect(inputTokenCeiling([{ content: "é€" }])).toBeGreaterThanOrEqual(5);
  });
});

describe("Paddle webhooks", () => {
  const sign = (body, ts) => `ts=${ts};h1=${createHmac("sha256", "s").update(`${ts}:${body}`).digest("hex")}`;
  test("accept only a fresh, correctly signed body", () => {
    expect(isValidPaddleSignature(sign("{}", 1000), "{}", "s", 1010)).toBe(true);
    expect(isValidPaddleSignature(sign("{}", 1000), '{"a":1}', "s", 1010)).toBe(false);
    expect(isValidPaddleSignature(sign("{}", 1000), "{}", "s", 2000)).toBe(false);
    expect(isValidPaddleSignature(sign("{}", 1000), "{}", "", 1010)).toBe(false);
    expect(isValidPaddleSignature(null, "{}", "s", 1010)).toBe(false);
  });
  test("read payments, and reverse only approved full refunds or chargebacks", () => {
    const paid = readPaddleEvent({ event_type: "transaction.completed", data: { id: "txn_1", currency_code: "USD", items: [{ price: { id: "pri_1" } }], details: { totals: { total: "1200" } }, custom_data: { user_id: "not-a-uuid" } } });
    expect(paid).toMatchObject({ type: "payment", amount: 12, priceId: "pri_1", userId: null });
    const free = readPaddleEvent({ event_type: "transaction.completed", data: { id: "txn_2", currency_code: "USD", items: [{ price: { id: "pri_1" } }], details: { totals: { total: "0" } } } });
    expect(free.type).toBe("ignore");
    const adj = (extra) => readPaddleEvent({ event_type: "adjustment.updated", data: { id: "adj_1", transaction_id: "txn_1", action: "refund", type: "full", status: "approved", ...extra } });
    expect(adj({}).type).toBe("refund");
    expect(adj({ type: "partial" }).type).toBe("ignore");
    expect(adj({ status: "pending_approval" }).type).toBe("ignore");
    expect(adj({ action: "chargeback", type: "partial" }).type).toBe("refund");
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
