import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { aiConfig, askModel } from "@/lib/ai-provider.server";
import { buildAiMessages, readAiReply, type AiStepId } from "@/lib/ai-steps";

/** Runs one AI step for a queued live run. Every call is metered first. */
export async function runAiStep(
  defId: AiStepId,
  config: Record<string, string>,
  userId: string,
): Promise<{ ok: true; outputs: Record<string, string> } | { ok: false; error: string }> {
  if (!aiConfig()) return { ok: false, error: "AI is not configured on this deployment. No action was attempted." };

  const { data: usageId, error: quotaError } = await supabaseAdmin.rpc("consume_ai_step_quota" as never, { _user_id: userId } as never);
  if (quotaError || !usageId) {
    return { ok: false, error: "AI step limit reached or unavailable. No action was attempted." };
  }

  const { system, user } = buildAiMessages(defId, config);
  const answer = await askModel([{ role: "system", content: system }, { role: "user", content: user }]);
  if (!answer.ok) return { ok: false, error: answer.status ? `AI provider returned HTTP ${answer.status}.` : "The AI request failed or timed out." };
  return readAiReply(defId, config, answer.text);
}
