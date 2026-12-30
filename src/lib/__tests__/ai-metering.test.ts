// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const calls = [];
let hold = "res-1";
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: async (fn, args) => (calls.push([fn, args]), { data: fn === "reserve_ai_credits" ? hold : null, error: null }) },
}));
const { askModel } = await import("@/lib/ai-provider.server");

const realFetch = globalThis.fetch;
afterAll(() => { globalThis.fetch = realFetch; });
let sent = 0;
const reply = (fn) => { globalThis.fetch = async () => (sent++, fn()); };
const settled = () => calls.filter(([fn]) => fn === "settle_ai_credits").map(([, a]) => a._actual);
const ask = () => askModel("user-1", [{ role: "user", content: "hello" }]);

beforeEach(() => {
  calls.length = 0; sent = 0; hold = "res-1";
  Object.assign(process.env, { AI_API_KEY: "k", AI_MODEL: "m", AI_INPUT_USD_PER_MTOK: "0.4", AI_OUTPUT_USD_PER_MTOK: "1.6" });
});

describe("metered AI calls", () => {
  test("no price configured or no credits means the provider is never called", async () => {
    reply(() => new Response("{}"));
    delete process.env.AI_OUTPUT_USD_PER_MTOK;
    expect((await ask()).ok).toBe(false);
    process.env.AI_OUTPUT_USD_PER_MTOK = "1.6";
    hold = null;
    expect((await ask()).ok).toBe(false);
    expect(sent).toBe(0);
  });
  test("charges real usage and returns the rest", async () => {
    reply(() => Response.json({ choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 1000, completion_tokens: 500 } }));
    expect(await ask()).toEqual({ ok: true, text: "hi" });
    expect(settled()).toEqual([4]);
    expect(calls[0][1]._credits).toBeGreaterThanOrEqual(4);
  });
  test("a rejected request is refunded; an unknown outcome is not", async () => {
    reply(() => new Response("no", { status: 429 }));
    await ask();
    expect(settled()).toEqual([0]);
    calls.length = 0;
    reply(() => { throw new Error("timeout"); });
    await ask();
    expect(settled()).toEqual([]);
  });
});
