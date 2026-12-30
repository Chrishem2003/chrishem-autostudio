/**
 * One place for model calls. Works with any OpenAI-compatible Chat Completions API
 * (OpenAI, OpenRouter, Gemini's OpenAI endpoint, a self-hosted model ...).
 */
type Message = { role: "system" | "user"; content: string };

export function aiConfig() {
  const key = process.env["AI_API_KEY"];
  const model = process.env["AI_MODEL"];
  if (!key || !model) return null;
  const base = (process.env["AI_API_BASE_URL"] || "https://api.openai.com/v1").replace(/\/+$/, "");
  return { key, model, url: `${base}/chat/completions` };
}

export async function askModel(
  messages: Message[],
  timeoutMs = 30_000,
): Promise<{ ok: true; text: string } | { ok: false; status: number }> {
  const config = aiConfig();
  if (!config) return { ok: false, status: 0 };
  try {
    const response = await fetch(config.url, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}` },
      body: JSON.stringify({ model: config.model, messages }),
    });
    if (!response.ok) return { ok: false, status: response.status };
    const body = (await response.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
    const text = (body.choices?.[0]?.message?.content ?? "").trim();
    return text ? { ok: true, text } : { ok: false, status: response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
