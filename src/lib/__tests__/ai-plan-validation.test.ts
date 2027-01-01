// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { validateAIPlan, type AIPlanCandidate } from "../ai-plan-validation";

const candidates: AIPlanCandidate[] = [
  { id: "trigger.webhook", kind: "trigger" },
  { id: "logic.filter", kind: "logic" },
  { id: "ai.classify", kind: "ai" },
  { id: "action.gmail", kind: "action" },
  { id: "output.report", kind: "output" },
];
const response = (defIds: unknown, rationale: unknown = "A concise plan.") => JSON.stringify({ defIds, rationale });

describe("validateAIPlan", () => {
  test("accepts a valid catalogue-backed plan", () => {
    expect(validateAIPlan(response(["trigger.webhook", "logic.filter", "action.gmail"]), candidates)).toEqual({
      defIds: ["trigger.webhook", "logic.filter", "action.gmail"],
      rationale: "A concise plan.",
    });
  });

  test("accepts a JSON object surrounded by model formatting", () => {
    expect(
      validateAIPlan("prefix " + response(["trigger.webhook", "ai.classify", "output.report"]) + " suffix", candidates)
        ?.defIds,
    ).toEqual(["trigger.webhook", "ai.classify", "output.report"]);
  });

  test("rejects malformed JSON and missing objects", () => {
    expect(validateAIPlan("not json", candidates)).toBeNull();
    expect(validateAIPlan('{"defIds":[}', candidates)).toBeNull();
  });

  test("rejects ids not present in the supplied catalogue", () => {
    expect(validateAIPlan(response(["trigger.webhook", "logic.filter", "action.unknown"]), candidates)).toBeNull();
  });

  test("rejects plans that contain only triggers and reasoning steps", () => {
    expect(validateAIPlan(response(["trigger.webhook", "logic.filter", "ai.classify"]), candidates)).toBeNull();
  });

  test("accepts an output step as a complete user-visible outcome", () => {
    expect(validateAIPlan(response(["trigger.webhook", "ai.classify", "output.report"]), candidates)?.defIds).toEqual([
      "trigger.webhook",
      "ai.classify",
      "output.report",
    ]);
  });

  test("rejects duplicate ids", () => {
    expect(validateAIPlan(response(["trigger.webhook", "logic.filter", "logic.filter"]), candidates)).toBeNull();
  });

  test("requires exactly one trigger and requires it first", () => {
    expect(validateAIPlan(response(["logic.filter", "trigger.webhook", "action.gmail"]), candidates)).toBeNull();
    expect(validateAIPlan(response(["trigger.webhook", "trigger.webhook", "action.gmail"]), candidates)).toBeNull();
  });

  test("requires between three and eight steps", () => {
    const nineCandidates = [
      ...candidates,
      { id: "logic.delay", kind: "logic" },
      { id: "ai.extract", kind: "ai" },
      { id: "action.slack", kind: "action" },
      { id: "output.audit", kind: "output" },
    ];
    expect(validateAIPlan(response(["trigger.webhook", "action.gmail"]), candidates)).toBeNull();
    expect(
      validateAIPlan(
        response([
          "trigger.webhook",
          "logic.filter",
          "ai.classify",
          "action.gmail",
          "output.report",
          "logic.delay",
          "ai.extract",
          "action.slack",
          "output.audit",
        ]),
        nineCandidates,
      ),
    ).toBeNull();
  });

  test("bounds and trims the rationale", () => {
    const result = validateAIPlan(
      response(["trigger.webhook", "logic.filter", "action.gmail"], "  " + "x".repeat(400) + "  "),
      candidates,
    );
    expect(result?.rationale).toHaveLength(280);
    expect(result?.rationale.startsWith("x")).toBe(true);
  });

  test("rejects ambiguous duplicate candidate identifiers", () => {
    expect(
      validateAIPlan(response(["trigger.webhook", "logic.filter", "action.gmail"]), [
        ...candidates,
        { id: "logic.filter", kind: "action" },
      ]),
    ).toBeNull();
  });
});
