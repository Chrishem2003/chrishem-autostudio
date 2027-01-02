import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { creditsForSuccessfulActions, type BillableAction } from "@/lib/automation-billing";
import type { ExecutedStep } from "@/lib/execute-step.server";
import type { WorkflowNode } from "@/lib/workflow";

export interface CreditReservation {
  id: string;
  credits: number;
}

/**
 * Classifies billable work from trusted node definitions, never from user
 * supplied credit weights. AI steps use the base AI-generation unit until a
 * provider/model-specific server pricing policy is configured.
 */
export function billableKindForNode(node: WorkflowNode): BillableAction["kind"] | null {
  if (node.defId.startsWith("ai.")) return "ai_generation";
  if (
    node.defId.startsWith("action.") ||
    node.defId === "output.webhook" ||
    (node.defId.startsWith("app.") && node.defId.includes(".create."))
  ) return "external_action";
  return null;
}

/** Reserve one base credit for each possible billable action/generation. */
export function estimateWorkflowCredits(nodes: readonly WorkflowNode[]): number {
  return nodes.filter((node) => billableKindForNode(node) !== null).length;
}

/** Build settlement facts from successful executed steps only. */
export function buildBillableActions(
  steps: readonly ExecutedStep[],
  nodes: readonly WorkflowNode[],
): BillableAction[] {
  const kindByNodeId = new Map(
    nodes.map((node) => [node.id, billableKindForNode(node)] as const),
  );
  return steps.flatMap((step) => {
    const kind = kindByNodeId.get(step.nodeId);
    return kind ? [{ kind, successful: step.status === "success" }] : [];
  });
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
  /** Unique persisted run-attempt identity; retries/continuations must not reuse a settled reservation. */
  executionRunId?: string;
}): Promise<CreditReservation | null> {
  if (!isCreditEnforcementEnabled() || input.estimatedCredits === 0) return null;
  const { data, error } = await supabaseAdmin.rpc("reserve_automation_credits", {
    p_user_id: input.userId,
    p_idempotency_key: input.executionRunId
      ? `execution-run:${input.executionRunId}`
      : `execution-job:${input.executionJobId}`,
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
  const actions = buildBillableActions(input.steps, input.nodes);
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
