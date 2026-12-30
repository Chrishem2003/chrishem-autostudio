// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, it } from "bun:test";
import { previewWorkflow } from "../workflow-preview";
import { buildTrace } from "../trace";

const node = (id, defId, config = {}) => ({
  id, defId, x: 0, y: 0, name: id, config,
  it("builds a structural trace without synthetic runtime variables or fake duration", () => {
    const nodes = [
      node("start", "trigger.manual"),
      node("request", "action.http", { url: "https://example.com", method: "GET" }),
    ];
    const trace = buildTrace(workflow(nodes, chain(nodes)));
    expect(trace.frames).toHaveLength(2);
    expect(trace.frames.every((frame) => frame.status === "preview")).toBe(true);
    expect(trace.frames.every((frame) => Object.keys(frame.varsIn).length === 0)).toBe(true);
    expect(trace.frames.every((frame) => Object.keys(frame.varsOut).length === 0)).toBe(true);
    expect(trace.frames.every((frame) => frame.added.length === 0 && frame.changed.length === 0)).toBe(true);
    expect(trace.totalMs).toBe(0);
  });

});
const workflow = (nodes, edges) => ({
  id: "wf", name: "Preview test", vertical: "general",
  nodes, edges, live: false, updatedAt: 0,
});
const chain = (nodes) => nodes.slice(1).map((n, i) => ({
  id: `e${i}`, from: nodes[i].id, to: n.id,
}));

describe("truthful workflow digital twin preview", () => {
  it("previews reviewed HTTP actions without sending a request", () => {
    const nodes = [
      node("start", "trigger.manual"),
      node("request", "action.http", { url: "https://example.com", method: "GET" }),
    ];
    const result = previewWorkflow(workflow(nodes, chain(nodes)));
    expect(result.map((step) => step.status)).toEqual(["preview", "preview"]);
    expect(result[1].detail).toContain("http.request");
    expect(result[1].detail).toContain("Deployment runtime verification");
    expect(result[1].detail).toContain("Preview sent nothing");
  });

  it("fails closed on invalid graph structure instead of inventing an execution order", () => {
    const nodes = [
      node("start", "trigger.manual"),
      node("left", "action.http", { url: "https://example.com" }),
      node("right", "action.http", { url: "https://example.org" }),
    ];
    const result = previewWorkflow(workflow(nodes, [
      { id: "e1", from: "start", to: "left" },
      { id: "e2", from: "start", to: "right" },
    ]));
    expect(result).toHaveLength(1);
    expect(result[0].status).toBe("failed");
    expect(result[0].detail).toMatch(/branching|chain/i);
  });

  it("identifies missing connector configuration before execution", () => {
    const nodes = [node("start", "trigger.manual"), node("request", "action.http")];
    const result = previewWorkflow(workflow(nodes, chain(nodes)));
    expect(result[1].status).toBe("failed");
    expect(result[1].detail).toMatch(/Destination URL is required/i);
    expect(result[1].detail).toContain("No external request was made");
  });

  it("does not claim catalogue-only CRM actions are executable", () => {
    const nodes = [
      node("start", "trigger.manual"),
      node("crm", "action.crm", { object: "Contact", match: "email" }),
    ];
    const result = previewWorkflow(workflow(nodes, chain(nodes)));
    expect(result[1].status).toBe("preview");
    expect(result[1].detail).toContain("Catalogue entry only");
    expect(result[1].detail).toContain("No connector or AI model was called");
  });

  it("validates local filter syntax but does not evaluate business data", () => {
    const nodes = [
      node("start", "trigger.manual"),
      node("filter", "logic.filter", { condition: 'status == "approved"' }),
    ];
    const result = previewWorkflow(workflow(nodes, chain(nodes)));
    expect(result[1].status).toBe("preview");
    expect(result[1].detail).toContain("No sample payload was supplied");
  });

  it("rejects invalid local filter syntax", () => {
    const nodes = [
      node("start", "trigger.manual"),
      node("filter", "logic.filter", { condition: "this is not a condition" }),
    ];
    const result = previewWorkflow(workflow(nodes, chain(nodes)));
    expect(result[1].status).toBe("failed");
    expect(result[1].detail).toContain("No action was attempted");
  });

  it("is deterministic across repeated previews", () => {
    const nodes = [
      node("start", "trigger.manual"),
      node("request", "action.http", { url: "https://example.com", method: "GET" }),
    ];
    const wf = workflow(nodes, chain(nodes));
    expect(previewWorkflow(wf)).toEqual(previewWorkflow(wf));
  });
});
