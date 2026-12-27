import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { buildAiMessages, readAiReply, type AiStepId } from "@/lib/ai-steps";

const GATEWAY = "https://ai.gateway.lovable.dev/v1/responses";

/** Runs one AI step for a queued live run. Every call is metered first. */
export async function runAiStep(
  defId: AiStepId,
  config: Record<string, string>,
  userId: string,
): Promise<{ ok: true; outputs: Record<string, string> } | { ok: false; error: string }> {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) return { ok: false, error: "AI is not configured on this deployment. No action was attempted." };

  const { data: usageId, error: quotaError } = await supabaseAdmin.rpc("consume_ai_step_quota" as never, { _user_id: userId } as never);
  if (quotaError || !usageId) {
    return { ok: false, error: "AI step limit reached or unavailable. No action was attempted." };
  }

  const { system, user } = buildAiMessages(defId, config);
  try {
    const response = await fetch(GATEWAY, {
      method: "POST",
      signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/json", "Lovable-API-Key": key },
      body: JSON.stringify({
        model: "openai/gpt-6-astra",
        input: [{ role: "system", content: system }, { role: "user", content: user }],
      }),
    });
    if (!response.ok) return { ok: false, error: `AI provider returned HTTP ${response.status}.` };
    const body = (await response.json()) as { output_text?: string; output?: Array<{ content?: Array<{ text?: string }> }> };
    const reply = body.output_text ?? (body.output ?? []).flatMap((o) => o.content ?? []).map((c) => c.text ?? "").join("");
    return readAiReply(defId, config, reply);
  } catch {
    return { ok: false, error: "The AI request failed or timed out." };
  }
}
