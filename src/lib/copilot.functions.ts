import { createServerFn } from "@tanstack/react-start";
import { builderPrompt, readAiPlan, type AiPlan } from "@/lib/ai-plan";
import { askModel } from "@/lib/ai-provider.server";
import { NODES } from "@/lib/automation-catalog";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface ComposeInput {
  intent: string;
  vertical: string;
  candidateIds: string[];
}

export type ComposeResult = { ok: true; plan: AiPlan } | { ok: false; error: string };

/**
 * Turns a business outcome sentence into a configured workflow built from the
 * catalog. Failure is never fatal — the client falls back to `intent.ts`.
 */
export const composeFlow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: ComposeInput) => {
    if (!input || typeof input.intent !== "string" || input.intent.trim().length < 3) {
      throw new Error("Describe the outcome in a sentence.");
    }
    return {
      intent: input.intent.slice(0, 2000),
      vertical: String(input.vertical ?? "general").slice(0, 60),
      // Only catalog ids are accepted; step descriptions come from the server's own catalog.
      candidateIds: (input.candidateIds ?? []).filter((id) => Object.hasOwn(NODES, id)).slice(0, 60),
    };
  })
  .handler(async ({ context, data }): Promise<ComposeResult> => {
    const answer = await askModel(
      context.userId,
      [
        { role: "system", content: "You are an automation architect. You answer with strict JSON and nothing else." },
        { role: "user", content: builderPrompt(data.intent, data.vertical, data.candidateIds) },
      ],
      { timeoutMs: 25_000 },
    );
    if (!answer.ok) return { ok: false, error: answer.error };
    const plan = readAiPlan(answer.text, data.intent, new Set(data.candidateIds));
    return plan ? { ok: true, plan } : { ok: false, error: "AI returned no usable steps." };
  });
