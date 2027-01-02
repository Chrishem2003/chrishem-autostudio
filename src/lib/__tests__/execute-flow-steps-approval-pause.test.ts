// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { executeFlowSteps } from "@/lib/execute-flow-steps.server";
import type { WorkflowNode } from "@/lib/workflow";

const nodes: WorkflowNode[] = [
  { id: "start", defId: "trigger.manual", name: "Manual trigger", x: 0, y: 0, config: {} },
  { id: "approval", defId: "logic.approval", name: "Manager approval", x: 0, y: 100, config: { approver: "owner@example.com" } },
  { id: "deliver", defId: "action.http", name: "Deliver result", x: 0, y: 200, config: { method: "POST", url: "https://example.com" } },
];

const baseInput = (overrides = {}) => ({
  nodes,
  flowName: "approval pause test",
  userId: "owner-1",
  mode: "live",
  startedAtMs: Date.now(),
  maxRuntimeMs: 30_000,
  persistIntent: async (_node, index) => ({ id: `intent-${index}` }),
  persistOutcome: async () => true,
  execute: async ({ node }) => ({
    nodeId: node.id,
    label: node.name,
    status: "success",
    ms: 1,
    detail: "Completed",
  }),
  ...overrides,
});

describe("approval pause boundary", () => {
  test("pauses after persisting the approval-node intent and before executing it or later actions", async () => {
    const intents: string[] = [];
    const executions: string[] = [];
    const pauseCalls: string[] = [];
    const outcomes: string[] = [];

    const result = await executeFlowSteps(baseInput({
      persistIntent: async (node, index) => {
        intents.push(`${node.id}:${index}`);
        return { id: `intent-${index}` };
      },
      execute: async ({ node }) => {
        executions.push(node.id);
        return { nodeId: node.id, label: node.name, status: "success", ms: 1, detail: "Completed" };
      },
      persistOutcome: async (_id, step) => {
        outcomes.push(step.nodeId);
        return true;
      },
      pauseBeforeExecute: async ({ node, index, intentId }) => {
        pauseCalls.push(`${node.id}:${index}:${intentId}`);
        return node.defId === "logic.approval";
      },
    }));

    expect(result).toMatchObject({ failed: false, paused: true });
    expect(intents).toEqual(["start:0", "approval:1"]);
    expect(executions).toEqual(["start"]);
    expect(outcomes).toEqual(["start"]);
    expect(pauseCalls).toEqual(["start:0:intent-0", "approval:1:intent-1"]);
  });

  test("fails closed when the approval persistence hook throws", async () => {
    const executions: string[] = [];
    const intents: string[] = [];

    const result = await executeFlowSteps(baseInput({
      persistIntent: async (node, index) => {
        intents.push(node.id);
        return { id: `intent-${index}` };
      },
      execute: async ({ node }) => {
        executions.push(node.id);
        return { nodeId: node.id, label: node.name, status: "success", ms: 1, detail: "Completed" };
      },
      pauseBeforeExecute: async ({ node }) => {
        if (node.defId === "logic.approval") throw new Error("approval store unavailable");
        return false;
      },
    }));

    expect(result.failed).toBe(true);
    expect(result.paused).not.toBe(true);
    expect(intents).toEqual(["start", "approval"]);
    expect(executions).toEqual(["start"]);
    expect(result.steps.at(-1)?.detail).toMatch(/No action was attempted/i);
  });
});
