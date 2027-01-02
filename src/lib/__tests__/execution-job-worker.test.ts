// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { processOneExecutionJob } from "../execution-job-worker";

const job = {
  id: "job-1",
  automationId: "automation-1",
  triggerType: "webhook",
  payload: {},
  attempts: 1,
  maxAttempts: 3,
  workerToken: "token-1",
  idempotencyKey: "stable-job-key",
};

function dependencies(overrides = {}) {
  const calls = { finished: [], heartbeats: 0 };
  return {
    calls,
    deps: {
      claim: async () => job,
      heartbeat: async () => { calls.heartbeats++; return true; },
      execute: async () => ({ status: "succeeded", sideEffectCertainty: "effect_confirmed" }),
      finish: async (_job, status, error, retryAt) => {
        calls.finished.push({ status, error, retryAt });
        return true;
      },
      ...overrides,
    },
  };
}

describe("processOneExecutionJob", () => {
  test("returns empty when no job is ready", async () => {
    const { deps } = dependencies({ claim: async () => null });
    expect(await processOneExecutionJob(deps)).toEqual({ outcome: "empty" });
  });

  test("does not execute or finalize when the queue claim is malformed", async () => {
    let executeCalls = 0;
    let finishCalls = 0;
    const { deps } = dependencies({
      claim: async () => {
        throw new Error("Queue claim row has invalid attempt counters.");
      },
      execute: async () => {
        executeCalls++;
        return { status: "succeeded", sideEffectCertainty: "effect_confirmed" };
      },
      finish: async () => {
        finishCalls++;
        return true;
      },
    });

    await expect(processOneExecutionJob(deps)).rejects.toThrow("invalid attempt counters");
    expect(executeCalls).toBe(0);
    expect(finishCalls).toBe(0);
  });

  test("finalizes successful execution", async () => {
    const { deps, calls } = dependencies();
    const result = await processOneExecutionJob(deps);
    expect(result).toEqual({ outcome: "finished", jobId: "job-1", status: "succeeded" });
    expect(calls.finished[0].status).toBe("succeeded");
  });

  test("routes an explicit workflow pause to review without applying retry policy", async () => {
    const { deps, calls } = dependencies({
      execute: async () => ({ status: "paused", sideEffectCertainty: "not_attempted" }),
    });
    const result = await processOneExecutionJob(deps);
    expect(result).toEqual({ outcome: "finished", jobId: "job-1", status: "needs_review" });
    expect(calls.finished).toHaveLength(1);
    expect(calls.finished[0].status).toBe("needs_review");
    expect(calls.finished[0].error).toContain("human approval checkpoint");
  });

  test("routes uncertain failures to manual review", async () => {
    const { deps, calls } = dependencies({
      execute: async () => ({ status: "failed", sideEffectCertainty: "uncertain", error: "Timed out" }),
    });
    const result = await processOneExecutionJob(deps);
    expect(result.status).toBe("needs_review");
    expect(calls.finished[0].status).toBe("needs_review");
  });

  test("requeues only a failure known to have no side effect", async () => {
    const { deps, calls } = dependencies({
      execute: async () => ({ status: "failed", sideEffectCertainty: "not_attempted", error: "Preflight failed" }),
    });
    const result = await processOneExecutionJob(deps);
    expect(result.status).toBe("queued");
    expect(calls.finished[0].status).toBe("queued");
  });

  test("does not spin retries for permanent preflight/configuration failures", async () => {
    const { deps, calls } = dependencies({
      execute: async () => ({
        status: "failed",
        sideEffectCertainty: "not_attempted",
        retryable: false,
        error: "Gmail needs verification",
      }),
    });
    const result = await processOneExecutionJob(deps);
    expect(result.status).toBe("failed");
    expect(calls.finished[0].status).toBe("failed");
    expect(calls.finished[0].retryAt).toBeNull();
  });

  test("preserves scheduled retry time for transient lock contention", async () => {
    const retryAt = new Date(Date.now() + 30_000).toISOString();
    const { deps, calls } = dependencies({
      execute: async () => ({
        status: "failed",
        sideEffectCertainty: "not_attempted",
        retryable: true,
        retryAt,
        error: "Automation is busy",
      }),
    });
    const result = await processOneExecutionJob(deps);
    expect(result.status).toBe("queued");
    expect(calls.finished[0].retryAt).toBe(retryAt);
  });

  test("passes the stable idempotency key through the retry policy", async () => {
    const { deps, calls } = dependencies({
      execute: async () => ({
        status: "failed",
        sideEffectCertainty: "uncertain",
        error: "Provider timeout",
        providerSupportsIdempotency: true,
      }),
    });
    const result = await processOneExecutionJob(deps);
    expect(result.status).toBe("queued");
    expect(calls.finished[0].status).toBe("queued");
  });

  test("does not finalize after heartbeat detects a lost lease", async () => {
    const { deps, calls } = dependencies({
      execute: async (_job, context) => {
        await context.heartbeat();
        return { status: "succeeded", sideEffectCertainty: "effect_confirmed" };
      },
      heartbeat: async () => false,
    });
    expect(await processOneExecutionJob(deps)).toEqual({ outcome: "lease_lost", jobId: "job-1" });
    expect(calls.finished).toHaveLength(0);
  });

  test("fails closed when heartbeat transport throws", async () => {
    const { deps, calls } = dependencies({
      execute: async (_job, context) => {
        const alive = await context.heartbeat();
        expect(alive).toBe(false);
        return { status: "succeeded", sideEffectCertainty: "effect_confirmed" };
      },
      heartbeat: async () => { throw new Error("database unavailable"); },
    });
    expect(await processOneExecutionJob(deps)).toEqual({ outcome: "lease_lost", jobId: "job-1" });
    expect(calls.finished).toHaveLength(0);
  });

  test("reports uncertain finalization when finish transport throws", async () => {
    const { deps } = dependencies({
      finish: async () => { throw new Error("database unavailable"); },
    });
    expect(await processOneExecutionJob(deps)).toEqual({
      outcome: "finalization_rejected",
      jobId: "job-1",
    });
  });

  test("treats thrown execution errors as uncertain", async () => {
    const { deps, calls } = dependencies({ execute: async () => { throw new Error("network timeout"); } });
    const result = await processOneExecutionJob(deps);
    expect(result.status).toBe("needs_review");
    expect(calls.finished[0].error).toContain("network timeout");
  });

  test("redacts provider secrets before durable job finalization", async () => {
    const { deps, calls } = dependencies({
      execute: async () => ({
        status: "failed",
        sideEffectCertainty: "uncertain",
        error: "Provider timeout for https://provider.test/send?token=secret Bearer abc.def.ghi api_key=sk_live_123",
      }),
    });
    await processOneExecutionJob(deps);
    const persistedError = calls.finished[0].error;
    expect(persistedError).not.toContain("provider.test");
    expect(persistedError).not.toContain("token=secret");
    expect(persistedError).not.toContain("abc.def.ghi");
    expect(persistedError).not.toContain("sk_live_123");
    expect(persistedError).toContain("[REDACTED_URL]");
    expect(persistedError).toContain("[REDACTED_AUTH]");
    expect(persistedError).toContain("[REDACTED_SECRET]");
  });

  test("never re-executes a confirmed provider action when finalization is rejected", async () => {
    let executeCalls = 0;
    let finishCalls = 0;
    const { deps } = dependencies({
      execute: async () => {
        executeCalls++;
        return { status: "succeeded", sideEffectCertainty: "effect_confirmed" };
      },
      finish: async () => {
        finishCalls++;
        return false;
      },
    });

    expect(await processOneExecutionJob(deps)).toEqual({
      outcome: "finalization_rejected",
      jobId: "job-1",
    });
    expect(executeCalls).toBe(1);
    expect(finishCalls).toBe(1);
  });

  test("does not retry execution in-process after finalization transport failure", async () => {
    let executeCalls = 0;
    let finishCalls = 0;
    const { deps } = dependencies({
      execute: async () => {
        executeCalls++;
        return { status: "succeeded", sideEffectCertainty: "effect_confirmed" };
      },
      finish: async () => {
        finishCalls++;
        throw new Error("database connection lost");
      },
    });

    const result = await processOneExecutionJob(deps);
    expect(result).toEqual({ outcome: "finalization_rejected", jobId: "job-1" });
    expect(executeCalls).toBe(1);
    expect(finishCalls).toBe(1);
  });

  test("reports rejected finalization instead of claiming success", async () => {
    const { deps } = dependencies({ finish: async () => false });
    expect(await processOneExecutionJob(deps)).toEqual({
      outcome: "finalization_rejected",
      jobId: "job-1",
    });
  });
});
