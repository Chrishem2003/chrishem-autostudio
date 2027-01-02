// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, it } from "bun:test";
import { createActionDigest, createActionIdempotencyKey } from "@/lib/execution-action-receipts.server";
import type { WorkflowNode } from "@/lib/workflow";

const node = (config: Record<string, string>): WorkflowNode => ({
  id: "send-email",
  defId: "action.gmail",
  name: "Send email",
  x: 0,
  y: 0,
  config,
});

describe("durable provider action identity", () => {
  it("canonicalizes object key order when hashing action configuration", () => {
    expect(createActionDigest(node({ to: "client@example.com", subject: "Invoice" })))
      .toBe(createActionDigest(node({ subject: "Invoice", to: "client@example.com" })));
  });

  it("changes the digest when the action payload changes", () => {
    expect(createActionDigest(node({ to: "client@example.com", subject: "Invoice" })))
      .not.toBe(createActionDigest(node({ to: "other@example.com", subject: "Invoice" })));
  });

  it("keeps the idempotency key stable for a job step and distinct across steps", () => {
    const identity = {
      jobId: "20000000-0000-4000-8000-000000000011",
      workerToken: "50000000-0000-4000-8000-000000000011",
      runId: "30000000-0000-4000-8000-000000000011",
      workflowDigest: "a".repeat(64),
      stepIndex: 2,
    };
    expect(createActionIdempotencyKey(identity)).toBe(createActionIdempotencyKey({
      ...identity,
      workerToken: "50000000-0000-4000-8000-000000000099",
    }));
    expect(createActionIdempotencyKey(identity)).not.toBe(createActionIdempotencyKey({
      ...identity,
      stepIndex: 3,
    }));
  });
});
