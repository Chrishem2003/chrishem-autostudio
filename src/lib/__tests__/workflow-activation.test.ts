// @ts-nocheck -- Bun provides test types at runtime.
import { describe, expect, test } from "bun:test";
import { validateWorkflowActivationShape } from "../workflow-activation";

const valid = {
  nodes: [
    { id: "trigger-1", defId: "trigger.manual", name: "Manual trigger" },
    { id: "output-1", defId: "output.audit", name: "Audit output" },
  ],
  edges: [{ id: "edge-1", from: "trigger-1", to: "output-1" }],
};

describe("workflow activation shape", () => {
  test("accepts a connected supported trigger and outcome", () => {
    expect(validateWorkflowActivationShape(valid)).toEqual([]);
  });

  test("rejects a workflow without a trigger or outcome", () => {
    expect(validateWorkflowActivationShape({
      nodes: [{ id: "logic-1", defId: "logic.filter", name: "Filter" }],
      edges: [],
    })).toEqual(expect.arrayContaining([
      "Add at least one supported trigger before activation.",
      "Add at least one action or output step so the workflow has an outcome.",
    ]));
  });

  test("rejects unknown nodes and floating steps", () => {
    const issues = validateWorkflowActivationShape({
      nodes: [
        ...valid.nodes,
        { id: "unknown-1", defId: "not.real", name: "Unknown" },
      ],
      edges: valid.edges,
    });
    expect(issues.some((issue) => issue.includes("unknown step type"))).toBe(true);
    expect(issues.some((issue) => issue.includes("floating steps"))).toBe(true);
  });

  test("rejects duplicate IDs, dangling edges, and cycles", () => {
    const issues = validateWorkflowActivationShape({
      nodes: [
        { id: "same", defId: "trigger.manual", name: "Trigger" },
        { id: "same", defId: "output.audit", name: "Output" },
      ],
      edges: [
        { id: "e1", from: "same", to: "missing" },
        { id: "e1", from: "same", to: "same" },
      ],
    });
    expect(issues.some((issue) => issue.includes("unique"))).toBe(true);
    expect(issues.some((issue) => issue.includes("missing step"))).toBe(true);
  });

  test("rejects cyclic graphs", () => {
    const issues = validateWorkflowActivationShape({
      nodes: [
        { id: "trigger", defId: "trigger.manual", name: "Trigger" },
        { id: "output", defId: "output.audit", name: "Output" },
      ],
      edges: [
        { id: "a", from: "trigger", to: "output" },
        { id: "b", from: "output", to: "trigger" },
      ],
    });
    expect(issues).toContain("This workflow contains a cycle. Remove the loop before activation.");
  });
});
