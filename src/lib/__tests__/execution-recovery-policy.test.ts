// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { evaluateExecutionRecovery } from "../execution-recovery-policy";

const digest = "a".repeat(64);
const base = {
  workflowDigest: digest,
  workflowNodeCount: 4,
  runStatus: "failed" as const,
  checkpoint: { workflowDigest: digest, nextStepIndex: 2 },
  receipts: [
    { stepIndex: 0, state: "confirmed" as const },
    { stepIndex: 1, state: "confirmed" as const },
  ],
};

describe("evaluateExecutionRecovery", () => {
  test("resumes from a matching checkpoint when all prior action receipts are confirmed", () => {
    expect(evaluateExecutionRecovery(base)).toEqual({
      kind: "resume", nextStepIndex: 2, reason: "verified_checkpoint",
    });
  });

  test("permits a confirmed receipt at the cursor after a crash before checkpoint persistence", () => {
    expect(evaluateExecutionRecovery({
      ...base,
      receipts: [...base.receipts, { stepIndex: 2, state: "confirmed" }],
    })).toEqual({
      kind: "resume", nextStepIndex: 2, reason: "confirmed_receipt_before_checkpoint",
    });
  });

  test("permits replay only when the current step is proven not attempted", () => {
    expect(evaluateExecutionRecovery({
      ...base,
      receipts: [...base.receipts, { stepIndex: 2, state: "not_attempted" }],
    })).toEqual({
      kind: "resume", nextStepIndex: 2, reason: "proven_not_attempted",
    });
  });

  test("blocks claimed and uncertain receipts", () => {
    for (const state of ["claimed", "uncertain"]) {
      expect(evaluateExecutionRecovery({
        ...base,
        receipts: [...base.receipts, { stepIndex: 2, state }],
      })).toEqual({ kind: "manual_review", reason: "external_action_outcome_uncertain" });
    }
  });

  test("blocks a changed workflow digest", () => {
    expect(evaluateExecutionRecovery({
      ...base,
      workflowDigest: "b".repeat(64),
    })).toEqual({ kind: "manual_review", reason: "workflow_changed_since_checkpoint" });
  });

  test("blocks unconfirmed actions before the checkpoint cursor", () => {
    expect(evaluateExecutionRecovery({
      ...base,
      receipts: [{ stepIndex: 0, state: "not_attempted" }, base.receipts[1]],
    })).toEqual({ kind: "manual_review", reason: "checkpoint_has_unconfirmed_prior_action" });
  });

  test("blocks receipts that appear beyond the checkpoint cursor", () => {
    expect(evaluateExecutionRecovery({
      ...base,
      receipts: [...base.receipts, { stepIndex: 3, state: "confirmed" }],
    })).toEqual({ kind: "manual_review", reason: "receipt_ahead_of_checkpoint" });
  });

  test("blocks duplicate receipt indexes and non-terminal runs", () => {
    expect(evaluateExecutionRecovery({
      ...base,
      receipts: [...base.receipts, base.receipts[0]],
    })).toEqual({ kind: "manual_review", reason: "invalid_or_duplicate_receipt_index" });
    expect(evaluateExecutionRecovery({ ...base, runStatus: "running" })).toEqual({
      kind: "manual_review", reason: "prior_run_not_terminal_failed",
    });
  });

  test("treats an entirely new job as fresh", () => {
    expect(evaluateExecutionRecovery({
      workflowDigest: digest,
      workflowNodeCount: 4,
      runStatus: "unknown",
      checkpoint: null,
      receipts: [],
    })).toEqual({ kind: "fresh", nextStepIndex: 0, reason: "no_prior_run" });
  });
});
