export type ApprovalDecisionState = "pending" | "approved" | "rejected" | "expired" | "cancelled";
export type ApprovalReceiptState = "claimed" | "confirmed" | "uncertain" | "not_attempted";

export interface ApprovalResumeSnapshot {
  approval: {
    status: ApprovalDecisionState;
    decidedBy: string | null;
    assignedTo: string;
    decidedAt: string | null;
    workflowDigest: string;
    checkpointVersion: number;
    nodeId: string;
    stepIndex: number;
  };
  job: { status: string };
  run: { status: string };
  workflow: { digest: string; nodeCount: number; nodeIds: readonly string[] };
  checkpoint: {
    workflowDigest: string;
    checkpointVersion: number;
    nextStepIndex: number;
  } | null;
  receipts: readonly { stepIndex: number; state: ApprovalReceiptState }[];
}

export type ApprovalResumeDecision =
  | { kind: "resume"; nextStepIndex: number; reason: "approved_checkpoint_verified" }
  | { kind: "blocked"; reason: string };

/**
 * Pure, fail-closed authorization policy for resuming a workflow after human approval.
 * The caller must load every field from trusted server-side database records.
 * This function never enqueues work or performs provider actions.
 */
export function evaluateApprovalResume(snapshot: ApprovalResumeSnapshot): ApprovalResumeDecision {
  const { approval, job, run, workflow, checkpoint } = snapshot;

  if (approval.status !== "approved" || !approval.decidedAt ||
      !approval.decidedBy || approval.decidedBy !== approval.assignedTo) {
    return { kind: "blocked", reason: "approval_not_authoritatively_approved" };
  }
  if (job.status !== "needs_review") {
    return { kind: "blocked", reason: "job_not_waiting_for_approval" };
  }
  if (run.status !== "failed") {
    return { kind: "blocked", reason: "paused_run_not_terminal" };
  }
  if (!/^[a-f0-9]{64}$/.test(workflow.digest) ||
      approval.workflowDigest !== workflow.digest) {
    return { kind: "blocked", reason: "workflow_changed_since_approval" };
  }
  if (!Number.isInteger(workflow.nodeCount) || workflow.nodeCount < 1 ||
      workflow.nodeCount > 100 || workflow.nodeIds.length !== workflow.nodeCount) {
    return { kind: "blocked", reason: "invalid_workflow_shape" };
  }
  if (!Number.isInteger(approval.stepIndex) || approval.stepIndex < 0 ||
      approval.stepIndex >= workflow.nodeCount ||
      workflow.nodeIds[approval.stepIndex] !== approval.nodeId) {
    return { kind: "blocked", reason: "approval_node_identity_mismatch" };
  }
  if (!checkpoint ||
      checkpoint.workflowDigest !== workflow.digest ||
      checkpoint.workflowDigest !== approval.workflowDigest) {
    return { kind: "blocked", reason: "checkpoint_workflow_mismatch" };
  }
  if (!Number.isInteger(checkpoint.checkpointVersion) ||
      checkpoint.checkpointVersion < 1 ||
      checkpoint.checkpointVersion !== approval.checkpointVersion) {
    return { kind: "blocked", reason: "checkpoint_version_changed" };
  }
  if (checkpoint.nextStepIndex !== approval.stepIndex) {
    return { kind: "blocked", reason: "checkpoint_cursor_changed" };
  }

  const seen = new Set<number>();
  for (const receipt of snapshot.receipts) {
    if (!Number.isInteger(receipt.stepIndex) ||
        receipt.stepIndex < 0 || receipt.stepIndex >= workflow.nodeCount ||
        seen.has(receipt.stepIndex)) {
      return { kind: "blocked", reason: "invalid_or_duplicate_action_receipt" };
    }
    seen.add(receipt.stepIndex);
    if (receipt.stepIndex >= checkpoint.nextStepIndex) {
      return { kind: "blocked", reason: "action_receipt_exists_at_or_after_approval_cursor" };
    }
    if (receipt.state !== "confirmed") {
      return { kind: "blocked", reason: "prior_action_receipt_not_confirmed" };
    }
  }

  return {
    kind: "resume",
    nextStepIndex: checkpoint.nextStepIndex,
    reason: "approved_checkpoint_verified",
  };
}
