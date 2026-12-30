import { askModel } from "@/lib/ai-provider.server";
import { buildAiMessages, readAiReply, type AiStepId } from "@/lib/ai-steps";

/** Runs one AI step for a queued live run. askModel charges the owner's credits. */
export async function runAiStep(
  defId: AiStepId,
  config: Record<string, string>,
  userId: string,
): Promise<{ ok: true; outputs: Record<string, string> } | { ok: false; error: string }> {
  const { system, user } = buildAiMessages(defId, config);
  const answer = await askModel(userId, [{ role: "system", content: system }, { role: "user", content: user }]);
  if (!answer.ok) return { ok: false, error: answer.error };
  return readAiReply(defId, config, answer.text);
}
