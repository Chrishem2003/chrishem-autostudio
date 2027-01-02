// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { assessWorkflowGovernance, getLiveExecutionGovernanceBlocker, insertRecommendedApprovalSteps } from "../workflow-governance";

describe("assessWorkflowGovernance", () => {
  test("estimates credits only for billable external actions", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.filter", name: "Filter", config: {} },
      { defId: "action.gmail", name: "Send mail", config: {} },
      { defId: "output.report", name: "Report", config: {} },
    ] });
    expect(result.estimatedCredits).toBe(1);
    expect(result.externalActions).toBe(1);
  });

  test("flags outbound webhook data transfer and missing prior approval", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "output.webhook", name: "Send webhook", config: {} },
    ] });
    expect(result.estimatedCredits).toBe(1);
    expect(result.externalActions).toBe(1);
    expect(result.findings.map((finding) => finding.code)).toContain("external_data_transfer");
    expect(result.findings.map((finding) => finding.code)).toContain("approval_gate_missing");
  });

  test("flags external communication and missing prior approval", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "action.gmail", name: "Send email", config: {} },
    ] });
    expect(result.requiresHumanApproval).toBe(true);
    expect(result.findings.map((finding) => finding.code)).toContain("external_communication");
    expect(result.findings.map((finding) => finding.code)).toContain("approval_gate_missing");
  });

  test("recognizes a human approval step before an external action", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.approval", name: "Manager approval", config: { approver: "manager@example.com" } },
      { defId: "action.gmail", name: "Send email", config: {} },
    ] });
    expect(result.approvalSteps).toBe(1);
    expect(result.findings.map((finding) => finding.code)).not.toContain("approval_gate_missing");
  });

  test("does not let an earlier or unconfigured approval authorize a later side effect", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.approval", name: "Generic approval", config: {} },
      { defId: "logic.filter", name: "Filter", config: {} },
      { defId: "action.gmail", name: "Send email", config: {} },
    ] });
    expect(result.findings.filter((finding) => finding.code === "approval_gate_missing")).toHaveLength(1);
  });

  test("requires a new approval scope for each high-impact action", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.approval", name: "Manager approval", config: { approver: "manager@example.com" } },
      { defId: "action.gmail", name: "Send email", config: {} },
      { defId: "action.slack", name: "Post update", config: {} },
    ] });
    expect(result.findings.filter((finding) => finding.code === "approval_gate_missing")).toHaveLength(1);
  });

  test("flags destructive HTTP methods as critical", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "action.http", name: "Delete remote record", config: { method: "DELETE" } },
    ] });
    expect(result.hasCriticalRisk).toBe(true);
    expect(result.findings.map((finding) => finding.severity)).toContain("critical");
  });

  test("does not invent financial or destructive risks for internal-only flows", () => {
    const result = assessWorkflowGovernance({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.filter", name: "Filter", config: {} },
      { defId: "output.report", name: "Report", config: {} },
    ] });
    expect(result.findings).toHaveLength(0);
    expect(result.requiresHumanApproval).toBe(false);
  });
});


describe("insertRecommendedApprovalSteps", () => {
  test("inserts a separately scoped approval before each risky action and preserves the draft", () => {
    const original = [
      { defId: "trigger.manual", name: "Manual", config: {}, reason: "Start" },
      { defId: "action.gmail", name: "Send email", config: { to: "ops@example.com" }, reason: "Notify" },
      { defId: "action.slack", name: "Post update", config: { channel: "#ops" }, reason: "Inform" },
    ];
    const result = insertRecommendedApprovalSteps(original);
    expect(result.map((step) => step.defId)).toEqual([
      "trigger.manual",
      "logic.approval",
      "action.gmail",
      "logic.approval",
      "action.slack",
    ]);
    expect(result[2]?.config).toEqual({ to: "ops@example.com" });
    expect(result[4]?.config).toEqual({ channel: "#ops" });
    expect(result[1]?.reason).toContain("safety gate");
    expect(result[3]?.reason).toContain("safety gate");
  });

  test("does not duplicate an existing scoped approval draft", () => {
    const result = insertRecommendedApprovalSteps([
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.approval", name: "Manager approval", config: { approver: "manager@example.com" } },
      { defId: "action.gmail", name: "Send email", config: {} },
    ]);
    expect(result.filter((step) => step.defId === "logic.approval")).toHaveLength(1);
  });

  test("leaves internal-only drafts unchanged", () => {
    const original = [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.filter", name: "Filter", config: {} },
      { defId: "output.report", name: "Report", config: {} },
    ];
    expect(insertRecommendedApprovalSteps(original).map((step) => step.defId)).toEqual(original.map((step) => step.defId));
  });

  test("is idempotent when applied repeatedly", () => {
    const original = [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "action.gmail", name: "Send email", config: {} },
    ];
    const once = insertRecommendedApprovalSteps(original);
    const twice = insertRecommendedApprovalSteps(once);
    expect(twice.map((step) => step.defId)).toEqual(once.map((step) => step.defId));
  });
});


describe("getLiveExecutionGovernanceBlocker", () => {
  test("blocks a high-impact live action before any provider execution when its scoped approval is missing", () => {
    const blocker = getLiveExecutionGovernanceBlocker({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "action.gmail", name: "Send customer email", config: { to: "customer@example.com" } },
    ] });
    expect(blocker).toContain("Live execution blocked before any workflow step");
    expect(blocker).toContain("Configure a scoped reviewer gate");
  });

  test("does not block an internal-only workflow", () => {
    expect(getLiveExecutionGovernanceBlocker({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.filter", name: "Filter", config: { condition: "true" } },
      { defId: "output.report", name: "Report", config: {} },
    ] })).toBeNull();
  });

  test("does not treat a prior unconfigured approval as authorization", () => {
    const blocker = getLiveExecutionGovernanceBlocker({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.approval", name: "Approval", config: {} },
      { defId: "action.http", name: "Update remote system", config: { method: "PATCH", url: "https://example.com" } },
    ] });
    expect(blocker).not.toBeNull();
  });

  test("blocks even a configured approval node until durable pause/resume exists", () => {
    const blocker = getLiveExecutionGovernanceBlocker({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.approval", name: "Manager approval", config: { approver: "manager@example.com" } },
      { defId: "action.gmail", name: "Send email", config: {} },
    ] });
    expect(blocker).toContain("no durable pause/resume continuation handler");
    expect(blocker).toContain("No workflow step or external side effect was attempted");
  });

  test("blocks approval nodes even when no external action follows", () => {
    expect(getLiveExecutionGovernanceBlocker({ steps: [
      { defId: "trigger.manual", name: "Manual", config: {} },
      { defId: "logic.approval", name: "Manager approval", config: { approver: "manager@example.com" } },
      { defId: "output.report", name: "Report", config: {} },
    ] })).not.toBeNull();
  });
});
