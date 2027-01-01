// @ts-nocheck -- Bun's test runner supplies test types at runtime.
import { describe, expect, test } from "bun:test";
import { estimateWorkflowCredits } from "@/lib/execution-credit-metering.server";

describe("execution credit estimation", () => {
  test("reserves only external action nodes", () => {
    const nodes = [
      { id: "t", defId: "trigger.manual" },
      { id: "f", defId: "logic.filter" },
      { id: "m", defId: "logic.map" },
      { id: "a", defId: "action.gmail" },
      { id: "h", defId: "action.http" },
      { id: "w", defId: "output.webhook" },
      { id: "c", defId: "app.slack.create.message" },
    ];
    expect(estimateWorkflowCredits(nodes)).toBe(4);
  });

  test("does not reserve credits for a control-only workflow", () => {
    expect(estimateWorkflowCredits([
      { id: "t", defId: "trigger.manual" },
      { id: "f", defId: "logic.filter" },
      { id: "m", defId: "logic.map" },
    ])).toBe(0);
  });
});
