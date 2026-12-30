// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, it } from "bun:test";
import { fingerprintWorkflow, matchesWorkflowFingerprint } from "../workflow-fingerprint";

describe("immutable queued workflow intent", () => {
  const flow = {
    id: "flow-1",
    name: "Invoice approval",
    nodes: [{ id: "trigger", defId: "trigger.manual", config: { label: "Start" } }],
    edges: [],
  };

  it("produces a stable SHA-256 fingerprint independent of object key order", () => {
    const reordered = {
      edges: [],
      nodes: [{ config: { label: "Start" }, defId: "trigger.manual", id: "trigger" }],
      name: "Invoice approval",
      id: "flow-1",
    };
    expect(fingerprintWorkflow(flow)).toBe(fingerprintWorkflow(reordered));
    expect(fingerprintWorkflow(flow)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("changes the fingerprint when workflow intent changes", () => {
    const changed = { ...flow, nodes: [{ ...flow.nodes[0], config: { label: "Send payment" } }] };
    expect(fingerprintWorkflow(changed)).not.toBe(fingerprintWorkflow(flow));
  });

  it("accepts only a matching fingerprint embedded in the queued payload", () => {
    const payload = { triggerType: "manual", workflowFingerprint: fingerprintWorkflow(flow) };
    expect(matchesWorkflowFingerprint(payload, flow)).toBe(true);
    expect(matchesWorkflowFingerprint({ triggerType: "manual" }, flow)).toBe(false);
    expect(matchesWorkflowFingerprint({ workflowFingerprint: "not-a-hash" }, flow)).toBe(false);
  });

  it("rejects malformed or non-JSON workflow values", () => {
    expect(() => fingerprintWorkflow({ bad: Number.NaN })).toThrow(/JSON/i);
    const cyclic = {};
    cyclic.self = cyclic;
    expect(() => fingerprintWorkflow(cyclic)).toThrow(/circular/i);
  });
});