// @ts-nocheck -- Bun's test runner supplies test types at runtime.
import { describe, expect, test } from "bun:test";
import {
  AUTOMATION_PLANS,
  checkAutomationEntitlement,
  creditsForSuccessfulActions,
  type EntitlementSnapshot,
} from "@/lib/automation-billing";

const active: EntitlementSnapshot = {
  plan: "pro", status: "active", activeWorkflows: 4, runsToday: 12,
  concurrentRuns: 1, availableCredits: 800, periodEndsAt: "2027-02-01T00:00:00.000Z",
};

describe("automation billing policy", () => {
  test("charges successful external actions and excludes failed/control-flow steps", () => {
    expect(creditsForSuccessfulActions([
      { kind: "external_action", successful: true },
      { kind: "ai_generation", successful: true, creditWeight: 5 },
      { kind: "premium_connector", successful: false, creditWeight: 10 },
      { kind: "trigger", successful: true },
      { kind: "condition", successful: true },
      { kind: "transform", successful: true },
    ])).toBe(6);
  });

  test("rejects unsafe or zero credit weights", () => {
    expect(() => creditsForSuccessfulActions([
      { kind: "ai_generation", successful: true, creditWeight: 0 },
    ])).toThrow();
  });

  test("allows within-plan usage and reports remaining credits", () => {
    const decision = checkAutomationEntitlement(active, 250, new Date("2027-01-10T00:00:00.000Z"));
    expect(decision.allowed).toBe(true);
    if (decision.allowed) expect(decision.remainingCredits).toBe(550);
  });

  test("enforces subscription, workflow, daily, concurrency and credit limits", () => {
    const now = new Date("2027-01-10T00:00:00.000Z");
    expect(checkAutomationEntitlement({ ...active, status: "past_due" }, 1, now)).toEqual({ allowed: false, reason: "subscription_inactive" });
    expect(checkAutomationEntitlement({ ...active, activeWorkflows: 101 }, 1, now)).toEqual({ allowed: false, reason: "workflow_limit" });
    expect(checkAutomationEntitlement({ ...active, runsToday: 2_000 }, 1, now)).toEqual({ allowed: false, reason: "daily_run_limit" });
    expect(checkAutomationEntitlement({ ...active, concurrentRuns: 5 }, 1, now)).toEqual({ allowed: false, reason: "concurrency_limit" });
    expect(checkAutomationEntitlement({ ...active, availableCredits: 2 }, 3, now)).toEqual({ allowed: false, reason: "insufficient_credits" });
  });

  test("provides bounded, explicit plan limits", () => {
    expect(AUTOMATION_PLANS.creator.includedCredits).toBe(1_000);
    expect(AUTOMATION_PLANS.enterprise.maxConcurrentRuns).toBe(100);
  });
});
