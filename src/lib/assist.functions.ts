import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { aiConfig, askModel } from "@/lib/ai-provider.server";

async function ask(prompt: string): Promise<string | null> {
  const answer = await askModel([
    { role: "system", content: "You are a senior automation support engineer. Be specific, short, practical." },
    { role: "user", content: prompt },
  ]);
  return answer.ok ? answer.text : null;
}

/** "Explain this failure" — scoped to one run, fed only redacted step logs. */
export const explainFailure = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ runId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    const { data: run, error } = await context.supabase
      .from("run_logs")
      .select("status, trigger_type, error_summary, run_step_logs(node_label, status, error_detail, output_snapshot, step_index)")
      .eq("id", data.runId)
      .single();
    if (error || !run) throw new Error("Run not found.");
    const steps = [...(run.run_step_logs ?? [])].sort((a, b) => a.step_index - b.step_index);
    const failed = steps.find((s) => s.status === "failed" || s.status === "halted");
    const log = steps
      .map((s) => `${s.step_index + 1}. ${s.node_label} — ${s.status}${s.error_detail ? ` — ${s.error_detail}` : ""} — output: ${JSON.stringify(s.output_snapshot ?? {}).slice(0, 300)}`)
      .join("\n");
    // Paid model calls are metered; without quota the offline explanation is used.
    const quota = aiConfig() ? await context.supabase.rpc("consume_ai_plan_quota", { _task: "compose_flow" }) : null;
    const answer = !quota?.data ? null : await ask(
      `A workflow run ended with status "${run.status}". Summary: ${run.error_summary ?? "none"}.\nSteps:\n${log}\n\nIn 2-4 sentences: say exactly which step broke and why, then give the one concrete fix the user should make in the studio. No generic advice.`,
    );
    if (answer) return { explanation: answer, source: "ai" as const };
    return {
      explanation: failed
        ? `"${failed.node_label}" stopped the run${failed.error_detail ? `: ${failed.error_detail}` : ""}. Open the flow, check that step's fields are filled and its app account is connected, then dry-run again.`
        : "Every step finished — nothing failed in this run.",
      source: "offline" as const,
    };
  });
