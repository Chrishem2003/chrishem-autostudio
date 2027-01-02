export type DurableReceiptState = "claimed" | "confirmed" | "uncertain" | "not_attempted";

export interface RecoveryReceipt {
  stepIndex: number;
  state: DurableReceiptState;
}

export interface RecoveryCheckpoint {
  workflowDigest: string;
  nextStepIndex: number;
}

export interface ExecutionRecoverySnapshot {
  workflowDigest: string;
  workflowNodeCount: number;
  runStatus: "running" | "success" | "failed" | "cancelled" | "unknown";
  checkpoint: RecoveryCheckpoint | null;
  receipts: readonly RecoveryReceipt[];
}

export type ExecutionRecoveryDecision =
  | { kind: "fresh"; nextStepIndex: 0; reason: "no_prior_run" }
  | { kind: "resume"; nextStepIndex: number; reason: "verified_checkpoint" | "confirmed_receipt_before_checkpoint" | "proven_not_attempted" }
  | { kind: "manual_review"; reason: string };

/**
 * Pure fail-closed policy for deciding whether a durable job may resume.
 *
 * This policy does not claim exactly-once provider delivery. The worker must
 * still replay through the action receipt ledger and provider-native idempotency
 * where available. Any in-flight or uncertain receipt blocks unattended resume.
 */
export function evaluateExecutionRecovery(
  snapshot: ExecutionRecoverySnapshot,
): ExecutionRecoveryDecision {
  if (!/^[a-f0-9]{64}$/.test(snapshot.workflowDigest)) {
    return { kind: "manual_review", reason: "invalid_workflow_digest" };
  }
  if (!Number.isInteger(snapshot.workflowNodeCount) ||
      snapshot.workflowNodeCount < 0 || snapshot.workflowNodeCount > 100) {
    return { kind: "manual_review", reason: "invalid_workflow_size" };
  }

  if (!snapshot.checkpoint && snapshot.receipts.length === 0 && snapshot.runStatus === "unknown") {
    return { kind: "fresh", nextStepIndex: 0, reason: "no_prior_run" };
  }
  if (snapshot.runStatus !== "failed") {
    return { kind: "manual_review", reason: "prior_run_not_terminal_failed" };
  }

  const cursor = snapshot.checkpoint?.nextStepIndex ?? 0;
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > snapshot.workflowNodeCount) {
    return { kind: "manual_review", reason: "invalid_checkpoint_cursor" };
  }
  if (snapshot.checkpoint && snapshot.checkpoint.workflowDigest !== snapshot.workflowDigest) {
    return { kind: "manual_review", reason: "workflow_changed_since_checkpoint" };
  }

  const seen = new Set<number>();
  let reason: "verified_checkpoint" | "confirmed_receipt_before_checkpoint" | "proven_not_attempted" =
    snapshot.checkpoint ? "verified_checkpoint" : "proven_not_attempted";

  for (const receipt of snapshot.receipts) {
    if (!Number.isInteger(receipt.stepIndex) ||
        receipt.stepIndex < 0 || receipt.stepIndex >= snapshot.workflowNodeCount ||
        seen.has(receipt.stepIndex)) {
      return { kind: "manual_review", reason: "invalid_or_duplicate_receipt_index" };
    }
    seen.add(receipt.stepIndex);

    if (receipt.state === "claimed" || receipt.state === "uncertain") {
      return { kind: "manual_review", reason: "external_action_outcome_uncertain" };
    }
    if (receipt.stepIndex < cursor && receipt.state !== "confirmed") {
      return { kind: "manual_review", reason: "checkpoint_has_unconfirmed_prior_action" };
    }
    if (receipt.stepIndex > cursor) {
      return { kind: "manual_review", reason: "receipt_ahead_of_checkpoint" };
    }
    if (receipt.stepIndex === cursor && receipt.state === "confirmed") {
      reason = "confirmed_receipt_before_checkpoint";
    } else if (receipt.stepIndex === cursor && receipt.state === "not_attempted") {
      reason = "proven_not_attempted";
    }
  }

  return { kind: "resume", nextStepIndex: cursor, reason };
}
