/**
 * The only place that calls a model, so no call can skip payment.
 * Credits for the worst case are reserved first; the unused part is returned afterwards.
 * Works with any OpenAI-compatible Chat Completions API.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { creditsFor, inputTokenCeiling } from "@/lib/ai-credits";

type Message = { role: "system" | "user"; content: string };

const positive = (name: string, fallback = 0) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export function aiConfig() {
  const key = process.env["AI_API_KEY"];
  const model = process.env["AI_MODEL"];
  const inputUsdPerMTok = positive("AI_INPUT_USD_PER_MTOK");
  const outputUsdPerMTok = positive("AI_OUTPUT_USD_PER_MTOK");
  // Without prices the cost cannot be charged, so AI stays off.
  if (!key || !model || !inputUsdPerMTok || !outputUsdPerMTok) return null;
  const base = (process.env["AI_API_BASE_URL"] || "https://api.openai.com/v1").replace(/\/+$/, "");
  return {
    key,
    model,
    url: `${base}/chat/completions`,
    maxTokensField: base.includes("api.openai.com") ? "max_completion_tokens" : "max_tokens",
    rates: { inputUsdPerMTok, outputUsdPerMTok, markup: Math.max(1, positive("AI_MARKUP", 3)) },
  };
}

export type ModelAnswer = { ok: true; text: string } | { ok: false; error: string };

export async function askModel(
  userId: string,
  messages: Message[],
  { timeoutMs = 30_000, maxTokens = 1500 } = {},
): Promise<ModelAnswer> {
  const config = aiConfig();
  if (!config) return { ok: false, error: "AI is not configured on this deployment." };

  // Billing functions are not in the generated Database type.
  const rpc = supabaseAdmin.rpc.bind(supabaseAdmin) as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: string | null; error: unknown }>;

  const reserved = creditsFor(config.rates, inputTokenCeiling(messages), maxTokens);
  const hold = await rpc("reserve_ai_credits", {
    _user_id: userId,
    _credits: reserved,
    _daily_cap: positive("AI_DAILY_CREDIT_CAP", 50_000),
    _free_daily_cap: positive("AI_DAILY_FREE_CREDIT_CAP", 1_000),
  });
  if (hold.error || !hold.data) return { ok: false, error: "Not enough AI credits. Add a credit pack or upgrade on the Billing page." };
  const settle = (credits: number) => rpc("settle_ai_credits", { _id: hold.data, _actual: credits });

  try {
    const response = await fetch(config.url, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}` },
      body: JSON.stringify({ model: config.model, messages, [config.maxTokensField]: maxTokens }),
    });
    if (!response.ok) {
      await settle(0); // rejected requests are not billed by providers
      return { ok: false, error: `AI provider returned HTTP ${response.status}.` };
    }
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const { prompt_tokens: input, completion_tokens: output } = body.usage ?? {};
    if (typeof input === "number" && typeof output === "number") await settle(creditsFor(config.rates, input, output));
    const text = (body.choices?.[0]?.message?.content ?? "").trim();
    return text ? { ok: true, text } : { ok: false, error: "The AI returned an empty answer." };
  } catch {
    // Timeout or dropped connection: the provider may still charge, so the hold stays.
    return { ok: false, error: "The AI request failed or timed out." };
  }
}
