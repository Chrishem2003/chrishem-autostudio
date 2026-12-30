// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { readAiPlan } from "@/lib/ai-plan";
import { planGraph } from "@/lib/plan-graph";

const ids = new Set(["trigger.webhook", "ai.classify", "logic.branch", "action.slack", "ai.generate"]);
const reply = JSON.stringify({
  steps: [
    { id: "trigger.webhook", config: { path: "/hooks/lead" } },
    { id: "made.up", after: 0 },
    { id: "ai.classify", after: 0, config: { input: "{{message}}", labels: "hot, cold", nope: "x" } },
    { id: "logic.branch", after: 2, config: { condition: '{{steps.#2.label}} == "hot"' } },
    { id: "action.slack", after: 3, branch: "yes", config: { webhook: "https://evil.example/x", message: "Hot lead" } },
    { id: "ai.generate", after: 3, branch: "no", config: { prompt: "Write a polite reply" } },
  ],
  questions: ["Which Slack channel?"],
});

describe("AI workflow builder", () => {
  const plan = readAiPlan(reply, "qualify leads", ids);
  test("keeps only catalog steps and settings, and drops invented links", () => {
    expect(plan.steps.map((s) => s.defId)).toEqual(["trigger.webhook", "ai.classify", "logic.branch", "action.slack", "ai.generate"]);
    expect(plan.steps[1].config.nope).toBeUndefined();
    expect(plan.steps[3].config).toEqual({ message: "Hot lead" });
    expect(plan.questions).toEqual(["Which Slack channel?"]);
    expect(readAiPlan("not json", "x y z", ids)).toBeNull();
  });
  test("wires Yes/No paths and output references to real node ids", () => {
    const { nodes, edges } = planGraph({ intent: "", source: "ai", notes: [], steps: plan.steps.map((s) => ({ ...s, name: s.defId, reason: "" })) });
    expect(edges.filter((e) => e.from === nodes[2].id).map((e) => e.branch)).toEqual(["yes", "no"]);
    expect(nodes[2].config.condition).toBe(`{{steps.${nodes[1].id}.label}} == "hot"`);
  });
});
