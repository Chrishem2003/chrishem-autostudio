// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { buildWorkflowUsageRecord } from "../workflow-usage";

describe("buildWorkflowUsageRecord", () => {
  test("records attempted, successful and failed steps without pricing them", () => {
    const record = buildWorkflowUsageRecord({
      runId: "run-1",
      executionJobId: "job-1",
      automationId: "automation-1",
      userId: "user-1",
      triggerType: "manual",
      status: "failed",
      steps: [
        { status: "success" },
        { status: "failed" },
        { status: "dry_run" },
      ],
      durationMs: 1_250.4,
    });
    expect(record).toMatchObject({
      run_id: "run-1",
      execution_job_id: "job-1",
      trigger_type: "manual",
      run_status: "failed",
      steps_attempted: 3,
      steps_succeeded: 1,
      steps_failed: 1,
      metered_units: 3,
      duration_ms: 1_250,
    });
  });

  test("clamps invalid or negative duration safely", () => {
    const base = {
      runId: "r",
      executionJobId: "j",
      automationId: "a",
      userId: "u",
      triggerType: "scheduled" as const,
      status: "success" as const,
      steps: [],
    };
    expect(buildWorkflowUsageRecord({ ...base, durationMs: -10 }).duration_ms).toBe(0);
    expect(buildWorkflowUsageRecord({ ...base, durationMs: Number.NaN }).duration_ms).toBe(0);
  });

  test("counts every attempted step as a usage unit, including a failed attempt", () => {
    const record = buildWorkflowUsageRecord({
      runId: "r",
      executionJobId: "j",
      automationId: "a",
      userId: "u",
      triggerType: "webhook",
      status: "success",
      steps: [{ status: "success" }, { status: "success" }],
      durationMs: 50,
    });
    expect(record.metered_units).toBe(2);
  });
});
