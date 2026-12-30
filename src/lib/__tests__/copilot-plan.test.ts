// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { validatePlannerStepIds } from "../copilot-plan";

const candidates = ["trigger.webhook", "ai.classify", "action.http", "output.audit"];

describe("validatePlannerStepIds", () => {
  test("accepts a unique, catalog-backed plan with one trigger first and an action", () => {
    expect(validatePlannerStepIds(
      ["trigger.webhook", "ai.classify", "action.http"],
      candidates,
    )).toEqual(["trigger.webhook", "ai.classify", "action.http"]);
  });

  test("rejects non-arrays and plans outside the supported size", () => {
    expect(validatePlannerStepIds("trigger.webhook", candidates)).toBeNull();
    expect(validatePlannerStepIds(["trigger.webhook", "action.http"], candidates)).toBeNull();
    expect(validatePlannerStepIds(
      ["trigger.webhook", "ai.classify", "action.http", "output.audit", "output.audit", "output.audit", "output.audit", "output.audit", "output.audit"],
      candidates,
    )).toBeNull();
  });

  test("rejects invented, non-candidate and duplicate node identifiers", () => {
    expect(validatePlannerStepIds(
      ["trigger.webhook", "ai.classify", "admin.delete-all"],
      candidates,
    )).toBeNull();
    expect(validatePlannerStepIds(
      ["trigger.webhook", "ai.classify", "action.http"],
      ["trigger.webhook", "ai.classify"],
    )).toBeNull();
    expect(validatePlannerStepIds(
      ["trigger.webhook", "ai.classify", "ai.classify"],
      candidates,
    )).toBeNull();
  });

  test("requires exactly one trigger at the beginning and at least one action", () => {
    expect(validatePlannerStepIds(
      ["ai.classify", "trigger.webhook", "action.http"],
      candidates,
    )).toBeNull();
    expect(validatePlannerStepIds(
      ["trigger.webhook", "trigger.webhook", "action.http"],
      candidates,
    )).toBeNull();
    expect(validatePlannerStepIds(
      ["trigger.webhook", "ai.classify", "output.audit"],
      candidates,
    )).toBeNull();
  });
});
