// @ts-nocheck -- Bun's test runner supplies test types at runtime.
import { describe, expect, test } from "bun:test";
import { buildBillableActions, estimateWorkflowCredits } from "@/lib/execution-credit-metering.server";

describe("execution credit estimation", () => {
  test("reserves external actions and AI generation steps but not control flow", () => {
    const nodes = [
      { id: "t", defId: "trigger.manual" },
      { id: "f", defId: "logic.filter" },
      { id: "m", defId: "logic.map" },
      { id: "a", defId: "action.gmail" },
      { id: "h", defId: "action.http" },
      { id: "w", defId: "output.webhook" },
      { id: "c", defId: "app.slack.create.message" },
      { id: "g", defId: "ai.generate" },
      { id: "i", defId: "ai.image" },
      { id: "s", defId: "ai.summarize" },
    ];
    expect(estimateWorkflowCredits(nodes)).toBe(7);
  });

  test("does not reserve credits for a control-only workflow", () => {
    expect(estimateWorkflowCredits([
      { id: "t", defId: "trigger.manual" },
      { id: "f", defId: "logic.filter" },
      { id: "m", defId: "logic.map" },
    ])).toBe(0);
  });
});

describe("AI generation settlement", () => {
  test("counts successful AI generations and external actions, never failed or control steps", () => {
    const nodes = [
      { id: "g", defId: "ai.generate" },
      { id: "i", defId: "ai.image" },
      { id: "a", defId: "action.gmail" },
      { id: "f", defId: "logic.filter" },
    ];
    const actions = buildBillableActions([
      { nodeId: "g", status: "success" },
      { nodeId: "i", status: "failed" },
      { nodeId: "a", status: "success" },
      { nodeId: "f", status: "success" },
    ], nodes);
    expect(actions).toEqual([
      { kind: "ai_generation", successful: true },
      { kind: "ai_generation", successful: false },
      { kind: "external_action", successful: true },
    ]);
  });
});
