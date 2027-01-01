import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { creditsForSuccessfulActions, type BillableAction } from "@/lib/automation-billing";
import type { ExecutedStep } from "@/lib/execute-step.server";
import type { WorkflowNode } from "@/lib/workflow";

export interface CreditReservation {
  id: string;
  credits: number;
}

/** Only known external/provider actions are reserved. Local logic and triggers are free. */
export function estimateWorkflowCredits(nodes: readonly WorkflowNode[]): number {
  return nodes.filter((node) =>
    node.defId.startsWith("action.") || node.defId === "output.webhook" ||
    (node.defId.startsWith("app.") && node.defId.includes(".create."))
  ).length;
}

/**
 * Credit enforcement is opt-in until staging billing accounts have been
 * provisioned and reconciled. The flag must not be enabled in production by
 * this code change; it is an operator-controlled rollout gate.
 */
export function isCreditEnforcementEnabled(): boolean {
  return process.env["AUTOSTUDIO_CREDIT_ENFORCEMENT_READY"] === "true";
}

export async function reserveWorkflowCredits(input: {
  userId: string;
  executionJobId: string;
  estimatedCredits: number;
}): Promise<CreditReservation | null> {
  if (!isCreditEnforcementEnabled() || input.estimatedCredits === 0) return null;
  const { data, error } = await supabaseAdmin.rpc("reserve_automation_credits", {
    p_user_id: input.userId,
    p_idempotency_key: `execution-job:${input.executionJobId}`,
    p_credits: input.estimatedCredits,
  });
  if (error || typeof data !== "string") {
    throw new Error("Automation credits could not be reserved. No workflow actions were started.");
  }
  return { id: data, credits: input.estimatedCredits };
}

export async function settleWorkflowCredits(input: {
  userId: string;
  reservation: CreditReservation;
  runId: string;
  steps: readonly ExecutedStep[];
  nodes: readonly WorkflowNode[];
}): Promise<number> {
  const billableIds = new Set(input.nodes.filter((node) =>
    node.defId.startsWith("action.") || node.defId === "output.webhook" ||
    (node.defId.startsWith("app.") && node.defId.includes(".create."))
  ).map((node) => node.id));
  const actions: BillableAction[] = input.steps
    .filter((step) => billableIds.has(step.nodeId))
    .map((step) => ({ kind: "external_action", successful: step.status === "success" }));
  const actualCredits = creditsForSuccessfulActions(actions);
  const { data, error } = await supabaseAdmin.rpc("settle_automation_credits", {
    p_user_id: input.userId,
    p_reservation_id: input.reservation.id,
    p_actual_credits: actualCredits,
    p_workflow_run_id: input.runId,
  });
  if (error || data !== true) {
    throw new Error("Workflow completed but credit settlement needs reconciliation.");
  }
  return actualCredits;
}

/** Release is only safe when execution is proven not to have started. */
export async function releaseWorkflowCredits(input: {
  userId: string;
  reservation: CreditReservation;
}): Promise<void> {
  const { data, error } = await supabaseAdmin.rpc("release_automation_credits", {
    p_user_id: input.userId,
    p_reservation_id: input.reservation.id,
  });
  if (error || data !== true) throw new Error("Unused workflow credits could not be released.");
}
