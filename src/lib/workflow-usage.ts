import type { ExecutedStep } from "@/lib/execute-step.server";

export type WorkflowUsageStatus = "success" | "failed";
export type WorkflowTriggerType = "manual" | "scheduled" | "webhook";

export interface WorkflowUsageRecord {
  run_id: string;
  execution_job_id: string;
  automation_id: string;
  user_id: string;
  trigger_type: WorkflowTriggerType;
  run_status: WorkflowUsageStatus;
  steps_attempted: number;
  steps_succeeded: number;
  steps_failed: number;
  metered_units: number;
  duration_ms: number;
}

/**
 * Build a transparent usage fact from a completed live run.
 * One metered unit means one attempted workflow step; it is not a monetary
 * charge and must not be converted into credits without an approved plan policy.
 */
export function buildWorkflowUsageRecord(input: {
  runId: string;
  executionJobId: string;
  automationId: string;
  userId: string;
  triggerType: WorkflowTriggerType;
  status: WorkflowUsageStatus;
  steps: readonly Pick<ExecutedStep, "status">[];
  durationMs: number;
}): WorkflowUsageRecord {
  const stepsAttempted = input.steps.length;
  const stepsSucceeded = input.steps.filter((step) => step.status === "success").length;
  const stepsFailed = input.steps.filter((step) => step.status === "failed").length;
  const durationMs = Number.isFinite(input.durationMs)
    ? Math.max(0, Math.min(2_147_483_647, Math.round(input.durationMs)))
    : 0;

  return {
    run_id: input.runId,
    execution_job_id: input.executionJobId,
    automation_id: input.automationId,
    user_id: input.userId,
    trigger_type: input.triggerType,
    run_status: input.status,
    steps_attempted: stepsAttempted,
    steps_succeeded: stepsSucceeded,
    steps_failed: stepsFailed,
    metered_units: stepsAttempted,
    duration_ms: durationMs,
  };
}
