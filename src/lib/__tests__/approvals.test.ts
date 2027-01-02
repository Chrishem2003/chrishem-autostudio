// @ts-nocheck
import { describe, expect, test } from "bun:test";
import { flowDigest, parseResumeState } from "@/lib/approvals";
import { executeFlowSteps } from "@/lib/execute-flow-steps.server";

const node = (id, defId, config = {}) => ({ id, defId, name: id, x: 0, y: 0, config });
const nodes = [
  node("start", "trigger.manual"),
  node("shape", "logic.map", { mapping: "amount=5" }),
  node("check", "logic.approval"),
  node("branch", "logic.branch", { condition: "1 > 0" }),
  node("second", "logic.approval"),
];
const edges = nodes.slice(1).map((n, i) => ({ id: `e${i}`, from: nodes[i].id, to: n.id, ...(nodes[i].defId === "logic.branch" ? { branch: "yes" } : {}) }));

const run = async (extra = {}) => {
  const ran = [];
  const result = await executeFlowSteps({
    nodes, edges, flowName: "f", userId: "u", mode: "live", startedAtMs: Date.now(), maxRuntimeMs: 10_000,
    persistIntent: async (n) => { ran.push(n.id); return { id: n.id }; },
    persistOutcome: async () => true,
    ...extra,
  });
  return { ...result, ran };
};

describe("approval steps", () => {
  test("pauses before the step, then resumes without repeating anything", async () => {
    const first = await run();
    expect(first.ran).toEqual(["start", "shape"]);
    expect(first.paused.node.id).toBe("check");

    const stored = parseResumeState(JSON.parse(JSON.stringify(first.paused.state)));
    const next = await run({ resume: stored, approvedNodeId: "check" });
    expect(next.ran).toEqual(["check", "branch"]);
    expect(next.paused.node.id).toBe("second");

    const last = await run({ resume: next.paused.state, approvedNodeId: "second" });
    expect(last.ran).toEqual(["second"]);
    expect(last.paused).toBeUndefined();
    expect(last.failed).toBe(false);
  });

  test("damaged stored state is refused", () => {
    expect(parseResumeState({ completed: [{ nodeId: "a", outcome: "maybe" }] })).toBeNull();
    expect(parseResumeState(null)).toBeNull();
  });

  test("editing the flow changes its fingerprint; moving boxes does not", () => {
    const base = flowDigest(nodes, edges);
    expect(flowDigest(nodes.map((n) => ({ ...n, x: 99 })), edges)).toBe(base);
    expect(flowDigest(nodes.map((n) => (n.id === "shape" ? { ...n, config: { mapping: "amount=500" } } : n)), edges)).not.toBe(base);
  });
});
