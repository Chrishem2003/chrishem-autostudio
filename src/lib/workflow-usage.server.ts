import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { buildWorkflowUsageRecord, type WorkflowTriggerType, type WorkflowUsageStatus } from "@/lib/workflow-usage";
import type { ExecutedStep } from "@/lib/execute-step.server";

/**
 * Persist one idempotent usage fact for a live run. A missing ledger row is a
 * hard worker error so the queue cannot report a fully accounted run.
 */
export async function recordWorkflowUsage(input: {
  runId: string;
  executionJobId: string;
  automationId: string;
  userId: string;
  triggerType: WorkflowTriggerType;
  status: WorkflowUsageStatus;
  steps: readonly ExecutedStep[];
  durationMs: number;
}): Promise<void> {
  const record = buildWorkflowUsageRecord(input);
  const { error } = await supabaseAdmin
    .from("workflow_usage_events")
    .upsert(record, { onConflict: "run_id", ignoreDuplicates: true });
  if (error) throw new Error("Could not persist workflow usage accounting.");
}
