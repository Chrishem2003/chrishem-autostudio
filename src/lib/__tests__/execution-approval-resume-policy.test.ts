// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { evaluateApprovalResume, type ApprovalResumeSnapshot } from "@/lib/execution-approval-resume-policy";

const digest = "a".repeat(64);
const baseSnapshot = (): ApprovalResumeSnapshot => ({
  approval: {
    status: "approved",
    decidedBy: "reviewer-1",
    assignedTo: "reviewer-1",
    decidedAt: "2027-01-02T08:00:00.000Z",
    workflowDigest: digest,
    checkpointVersion: 4,
    nodeId: "approval-node",
    stepIndex: 2,
  },
  job: { status: "needs_review" },
  run: { status: "failed" },
  workflow: {
    digest,
    nodeCount: 4,
    nodeIds: ["trigger", "prepare", "approval-node", "deliver"],
  },
  checkpoint: {
    workflowDigest: digest,
    checkpointVersion: 4,
    nextStepIndex: 2,
  },
  receipts: [
    { stepIndex: 1, state: "confirmed" },
  ],
});

describe("evaluateApprovalResume", () => {
  test("allows continuation only at the approved, digest-bound checkpoint", () => {
    expect(evaluateApprovalResume(baseSnapshot())).toEqual({
      kind: "resume",
      nextStepIndex: 2,
      reason: "approved_checkpoint_verified",
    });
  });

  test.each([
    ["pending decision", (s: ApprovalResumeSnapshot) => { s.approval.status = "pending"; }],
    ["missing decision actor", (s: ApprovalResumeSnapshot) => { s.approval.decidedBy = null; }],
    ["different decision actor", (s: ApprovalResumeSnapshot) => { s.approval.decidedBy = "other-user"; }],
    ["job is not held for approval", (s: ApprovalResumeSnapshot) => { s.job.status = "queued"; }],
    ["run is not terminal", (s: ApprovalResumeSnapshot) => { s.run.status = "running"; }],
    ["workflow digest changed", (s: ApprovalResumeSnapshot) => { s.workflow.digest = "b".repeat(64); }],
    ["approval digest changed", (s: ApprovalResumeSnapshot) => { s.approval.workflowDigest = "b".repeat(64); }],
    ["approval node identity changed", (s: ApprovalResumeSnapshot) => { s.approval.nodeId = "different-node"; }],
    ["checkpoint missing", (s: ApprovalResumeSnapshot) => { s.checkpoint = null; }],
    ["checkpoint version changed", (s: ApprovalResumeSnapshot) => { s.checkpoint!.checkpointVersion += 1; }],
    ["checkpoint cursor changed", (s: ApprovalResumeSnapshot) => { s.checkpoint!.nextStepIndex += 1; }],
    ["prior action outcome uncertain", (s: ApprovalResumeSnapshot) => { s.receipts[0]!.state = "uncertain"; }],
    ["prior action still claimed", (s: ApprovalResumeSnapshot) => { s.receipts[0]!.state = "claimed"; }],
    ["receipt exists after approval cursor", (s: ApprovalResumeSnapshot) => { s.receipts = [...s.receipts, { stepIndex: 3, state: "confirmed" }]; }],
    ["duplicate receipt index", (s: ApprovalResumeSnapshot) => { s.receipts = [...s.receipts, { stepIndex: 1, state: "confirmed" }]; }],
  ])("blocks when %s", (_label, mutate) => {
    const snapshot = baseSnapshot();
    mutate(snapshot);
    expect(evaluateApprovalResume(snapshot).kind).toBe("blocked");
  });
});
