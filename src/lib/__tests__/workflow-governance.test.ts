// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { assessWorkflowGovernance } from "../workflow-governance";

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
      { defId: "logic.approval", name: "Manager approval", config: {} },
      { defId: "action.gmail", name: "Send email", config: {} },
    ] });
    expect(result.approvalSteps).toBe(1);
    expect(result.findings.map((finding) => finding.code)).not.toContain("approval_gate_missing");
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
