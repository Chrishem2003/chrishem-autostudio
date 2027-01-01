// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { triggerFields } from "@/lib/event-trigger";
import { executeFlowSteps } from "@/lib/execute-flow-steps.server";
import { validateStepMappings } from "@/lib/validate-step-mappings";
import { isWebhookToken, webhookToken } from "@/lib/webhook-token.server";

describe("incoming links", () => {
  test("a token fits one flow and one key only", () => {
    const token = webhookToken("flow-a", "", "s");
    expect(isWebhookToken(token, "flow-a", "", "s")).toBe(true);
    expect(isWebhookToken(token, "flow-b", "", "s")).toBe(false);
    expect(isWebhookToken(token, "flow-a", "new", "s")).toBe(false);
    expect(isWebhookToken("x", "flow-a", "", "s")).toBe(false);
  });
  test("keeps only flat named values", () => {
    expect({ ...triggerFields({ name: "Ann", n: 2, deep: { a: 1 }, "bad key": "x", __proto__x: "y" }) }).toEqual({ name: "Ann", n: 2 });
    expect({ ...triggerFields([1]) }).toEqual({});
  });
  test("posted fields reach later steps", async () => {
    const nodes = [
      { id: "t", defId: "trigger.webhook", x: 0, y: 0, name: "In", config: {} },
      { id: "m", defId: "logic.map", x: 0, y: 0, name: "Map", config: { mapping: "greeting = Hi {{steps.t.name}}" } },
    ];
    const edges = [{ id: "e", from: "t", to: "m" }];
    expect(validateStepMappings(nodes, edges)).toBeNull();
    const result = await executeFlowSteps({
      nodes, edges, flowName: "f", userId: "u", mode: "live", startedAtMs: Date.now(), maxRuntimeMs: 5000,
      triggerData: { name: "Ann" },
      persistIntent: async () => ({ id: "i" }), persistOutcome: async () => true,
    });
    expect(result.failed).toBe(false);
    expect(result.steps[1].outputs.greeting).toBe("Hi Ann");
  });
});
