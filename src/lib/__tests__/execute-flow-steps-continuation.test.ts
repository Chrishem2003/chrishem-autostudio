// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { executeFlowSteps } from "@/lib/execute-flow-steps.server";
import type { WorkflowNode } from "@/lib/workflow";

const nodes: WorkflowNode[] = [
  { id: "trigger", defId: "trigger.manual", name: "Manual trigger", x: 0, y: 0, config: {} },
  { id: "prepare", defId: "trigger.manual", name: "Prepare context", x: 0, y: 100, config: {} },
  { id: "deliver", defId: "trigger.manual", name: "Deliver", x: 0, y: 200, config: {} },
];

describe("executeFlowSteps durable continuation", () => {
  test("resumes at the persisted cursor without replaying confirmed prior steps", async () => {
    const executed: string[] = [];
    const intents: Array<{ nodeId: string; index: number }> = [];
    const checkpoints: Array<{ index: number; priorOutputs: Record<string, unknown> }> = [];

    const result = await executeFlowSteps({
      nodes,
      resume: {
        nextStepIndex: 2,
        priorOutputs: {
          trigger: { triggerId: "trigger-1" },
          prepare: { preparedRecordId: "record-42" },
        },
      },
      flowName: "Continuation test",
      userId: "owner-1",
      mode: "live",
      startedAtMs: Date.now(),
      maxRuntimeMs: 30_000,
      execute: async ({ node, values }) => {
        executed.push(node.id);
        expect(values).toMatchObject({
          triggerId: "trigger-1",
          preparedRecordId: "record-42",
        });
        return {
          nodeId: node.id,
          label: node.name,
          status: "success",
          ms: 1,
          detail: "Completed",
          outputs: { deliveryId: "delivery-99" },
        };
      },
      persistIntent: async (node, index) => {
        intents.push({ nodeId: node.id, index });
        return { id: `intent-${index}` };
      },
      persistOutcome: async (_intentId, _step, _outcome, checkpoint) => {
        if (checkpoint) {
          checkpoints.push({
            index: checkpoint.index,
            priorOutputs: checkpoint.priorOutputs,
          });
        }
        return true;
      },
    });

    expect(result.failed).toBe(false);
    expect(executed).toEqual(["deliver"]);
    expect(intents).toEqual([{ nodeId: "deliver", index: 2 }]);
    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0]?.index).toBe(2);
    expect(checkpoints[0]?.priorOutputs).toMatchObject({
      trigger: { triggerId: "trigger-1" },
      prepare: { preparedRecordId: "record-42" },
      deliver: { deliveryId: "delivery-99" },
    });
  });

  test("rejects checkpoint outputs belonging to a step at or beyond the resume cursor", async () => {
    let intentCalls = 0;
    let executeCalls = 0;

    await expect(executeFlowSteps({
      nodes,
      resume: {
        nextStepIndex: 1,
        priorOutputs: {
          deliver: { deliveryId: "forged-future-output" },
        },
      },
      flowName: "Invalid continuation",
      userId: "owner-1",
      mode: "live",
      startedAtMs: Date.now(),
      maxRuntimeMs: 30_000,
      execute: async () => {
        executeCalls += 1;
        return {
          nodeId: "prepare",
          label: "Prepare context",
          status: "success",
          ms: 1,
          detail: "Completed",
        };
      },
      persistIntent: async () => {
        intentCalls += 1;
        return { id: "unexpected-intent" };
      },
      persistOutcome: async () => true,
    })).rejects.toThrow("Execution checkpoint contains output for a step that has not completed.");

    expect(intentCalls).toBe(0);
    expect(executeCalls).toBe(0);
  });
});
