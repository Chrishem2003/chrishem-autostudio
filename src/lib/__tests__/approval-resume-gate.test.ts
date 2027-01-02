// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { isApprovalResumeEnabled } from "@/lib/runtime-feature-gates";
import { getLiveExecutionGovernanceBlocker } from "@/lib/workflow-governance";

const step = (defId: string) => ({ defId, name: defId, config: { approver: "owner" } });

describe("approval resume rollout gate", () => {
  test("only the exact value true switches it on", () => {
    expect(isApprovalResumeEnabled({})).toBe(false);
    expect(isApprovalResumeEnabled({ AUTOSTUDIO_APPROVAL_RESUME_ENABLED: "TRUE" })).toBe(false);
    expect(isApprovalResumeEnabled({ AUTOSTUDIO_APPROVAL_RESUME_ENABLED: "true" })).toBe(true);
  });

  test("approval flows stay blocked until it is on", () => {
    const steps = [step("trigger.manual"), step("logic.approval"), step("action.slack")];
    expect(getLiveExecutionGovernanceBlocker({ steps })).toContain("Live execution blocked");
    expect(getLiveExecutionGovernanceBlocker({ steps }, { approvalResume: true })).toBeNull();
  });

  test("switching it on does not excuse an ungated high-impact action or a leading approval", () => {
    const ungated = [step("trigger.manual"), step("action.slack")];
    expect(getLiveExecutionGovernanceBlocker({ steps: ungated }, { approvalResume: true })).toContain("Live execution blocked");
    expect(getLiveExecutionGovernanceBlocker({ steps: [step("logic.approval")] }, { approvalResume: true })).toContain("at least one step");
  });
});
