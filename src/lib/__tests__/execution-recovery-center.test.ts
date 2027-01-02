// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { buildRecoveryQueue } from "../execution-recovery-center";

const run = (overrides = {}) => ({
  id: "run-1",
  automationId: "automation-1",
  status: "failed",
  startedAt: "2027-01-02T08:00:00.000Z",
  errorSummary: "Worker stopped",
  queueReviewRequired: false,
  steps: [],
  ...overrides,
});

describe("buildRecoveryQueue", () => {
  test("surfaces uncertain external outcomes as critical and names affected steps", () => {
    const items = buildRecoveryQueue([run({
      steps: [
        { id: "s1", label: "Create invoice", status: "failed", errorDetail: "Timeout", outcomeState: "uncertain" },
      ],
    })]);
    expect(items).toHaveLength(1);
    expect(items[0].severity).toBe("critical");
    expect(items[0].category).toBe("external_outcome_uncertain");
    expect(items[0].affectedSteps).toEqual(["Create invoice"]);
  });

  test("surfaces queue review when no step has an uncertain outcome", () => {
    const items = buildRecoveryQueue([run({ queueReviewRequired: true })]);
    expect(items[0].category).toBe("worker_lease_review");
  });

  test("deduplicates a run with uncertainty into the higher priority category", () => {
    const items = buildRecoveryQueue([run({
      queueReviewRequired: true,
      steps: [{ id: "s1", label: "Send message", status: "failed", errorDetail: null, outcomeState: "uncertain" }],
    })]);
    expect(items).toHaveLength(1);
    expect(items[0].category).toBe("external_outcome_uncertain");
  });

  test("orders critical cases before ordinary worker reviews", () => {
    const items = buildRecoveryQueue([
      run({ id: "review", queueReviewRequired: true }),
      run({ id: "critical", startedAt: "2027-01-01T08:00:00.000Z", steps: [
        { id: "s1", label: "Update record", status: "failed", errorDetail: null, outcomeState: "uncertain" },
      ] }),
    ]);
    expect(items.map((item) => item.id)).toEqual(["critical", "review"]);
  });

  test("does not create recovery items for ordinary failures or successful runs", () => {
    expect(buildRecoveryQueue([run(), run({ id: "ok", status: "success" })])).toEqual([]);
  });
});
