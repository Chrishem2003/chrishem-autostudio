import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { NODES } from "@/lib/automation-catalog";
import { classifyExecutionOutcome } from "@/lib/execution-outcome";
import { sanitizeStepOutputs } from "@/lib/safe-step-outputs";
import type { ExecutedStep, ExecutionMode } from "@/lib/execute-step.server";
import type { WorkflowNode } from "@/lib/workflow";

export interface DurableActionIdentity {
  jobId: string;
  workerToken: string;
  runId: string;
  workflowDigest: string;
  stepIndex: number;
}

type Execute = (args: {
  node: WorkflowNode;
  flowName: string;
  userId: string;
  mode: ExecutionMode;
  values?: Readonly<Record<string, string | number | boolean>>;
}) => Promise<ExecutedStep>;

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, stableValue(entry)]),
    );
  }
  return value;
}

export function createActionDigest(node: WorkflowNode): string {
  const tool = NODES[node.defId]?.tool ?? node.defId;
  return createHash("sha256")
    .update(JSON.stringify(stableValue({ defId: node.defId, tool, config: node.config })))
    .digest("hex");
}

export function createActionIdempotencyKey(identity: DurableActionIdentity): string {
  return `autostudio:v1:${identity.jobId}:${identity.workflowDigest}:${identity.stepIndex}`;
}

function safeOutputs(value: unknown): Readonly<Record<string, string | number | boolean>> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const output: Record<string, string | number | boolean> = Object.create(null) as Record<string, string | number | boolean>;
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)) return undefined;
    if (typeof entry !== "string" && typeof entry !== "number" && typeof entry !== "boolean") return undefined;
    if (typeof entry === "string" && entry.length > 8_000) return undefined;
    if (typeof entry === "number" && !Number.isFinite(entry)) return undefined;
    output[key] = entry;
  }
  return output;
}

function failedStep(node: WorkflowNode, detail: string): ExecutedStep {
  return {
    nodeId: node.id,
    label: node.name.slice(0, 160),
    status: "failed",
    ms: 0,
    detail: detail.slice(0, 500),
  };
}

/**
 * Executes a live external action only after a durable, lease-fenced receipt claim.
 * Confirmed receipts are restored without repeating the provider request. Unknown
 * outcomes are frozen for reconciliation rather than replayed.
 */
export async function executeStepWithDurableReceipt(input: {
  identity: DurableActionIdentity;
  node: WorkflowNode;
  flowName: string;
  userId: string;
  mode: ExecutionMode;
  values?: Readonly<Record<string, string | number | boolean>>;
  execute: Execute;
}): Promise<ExecutedStep> {
  const definition = NODES[input.node.defId];
  const receiptManaged = definition?.kind === "action" || definition?.kind === "output";
  if (!receiptManaged || input.mode !== "live") {
    return input.execute({
      node: input.node,
      flowName: input.flowName,
      userId: input.userId,
      mode: input.mode,
      ...(input.values ? { values: input.values } : {}),
    });
  }

  const actionDigest = createActionDigest(input.node);
  const providerKey = (definition.tool || input.node.defId).slice(0, 100);
  const idempotencyKey = createActionIdempotencyKey(input.identity);
  const claim = await supabaseAdmin.rpc("claim_execution_step_action", {
    _job_id: input.identity.jobId,
    _worker_token: input.identity.workerToken,
    _run_id: input.identity.runId,
    _step_index: input.identity.stepIndex,
    _node_id: input.node.id,
    _workflow_digest: input.identity.workflowDigest,
    _action_digest: actionDigest,
    _idempotency_key: idempotencyKey,
    _provider_key: providerKey,
  });

  if (claim.error || !claim.data?.[0]) {
    return failedStep(input.node, "The durable action claim could not be verified. No provider request was started.");
  }

  const disposition = claim.data[0].disposition;
  if (disposition === "confirmed") {
    const receipt = claim.data[0].provider_receipt;
    if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
      return failedStep(input.node, "A prior action was marked confirmed but its receipt was invalid. Manual reconciliation is required.");
    }
    const record = receipt as Record<string, unknown>;
    const outputs = safeOutputs(record["outputs"]);
    if (record["outputs"] !== undefined && !outputs) {
      return failedStep(input.node, "A prior confirmed action had an unsafe receipt payload. Manual reconciliation is required.");
    }
    return {
      nodeId: input.node.id,
      label: input.node.name.slice(0, 160),
      status: "success",
      ms: 0,
      detail: "Restored the previously confirmed provider receipt; the external action was not repeated.",
      ...(outputs ? { outputs } : {}),
    };
  }

  if (disposition !== "claimed") {
    const detail = disposition === "manual_review"
      ? "A previous attempt may already have changed the external system. This action is paused for manual reconciliation and was not repeated."
      : disposition === "conflict"
        ? "The action configuration differs from the durable receipt identity. Execution was blocked."
        : disposition === "lease_lost"
          ? "The worker lease was lost before the action claim. No provider request was started."
          : disposition === "run_mismatch"
            ? "The run does not match the durable execution job. No provider request was started."
            : "The durable action claim was rejected. No provider request was started.";
    return failedStep(input.node, detail);
  }

  let step: ExecutedStep;
  try {
    step = await input.execute({
      node: input.node,
      flowName: input.flowName,
      userId: input.userId,
      mode: input.mode,
      ...(input.values ? { values: input.values } : {}),
    });
  } catch {
    await supabaseAdmin.rpc("finalize_execution_step_action", {
      _job_id: input.identity.jobId,
      _worker_token: input.identity.workerToken,
      _run_id: input.identity.runId,
      _workflow_digest: input.identity.workflowDigest,
      _step_index: input.identity.stepIndex,
      _action_digest: actionDigest,
      _state: "uncertain",
      _provider_receipt: {},
    });
    return failedStep(input.node, "The provider action stopped unexpectedly. Its outcome is uncertain and requires reconciliation before retry.");
  }

  const safeStep = sanitizeStepOutputs(input.node, step);
  const outcome = classifyExecutionOutcome(safeStep.status, safeStep.detail);
  const receipt = outcome === "confirmed"
    ? { detail: safeStep.detail.slice(0, 500), outputs: safeStep.outputs ?? {} }
    : {};
  const finalized = await supabaseAdmin.rpc("finalize_execution_step_action", {
    _job_id: input.identity.jobId,
    _worker_token: input.identity.workerToken,
    _run_id: input.identity.runId,
    _workflow_digest: input.identity.workflowDigest,
    _step_index: input.identity.stepIndex,
    _action_digest: actionDigest,
    _state: outcome,
    _provider_receipt: receipt,
  });

  if (finalized.error || finalized.data !== true) {
    return failedStep(input.node, "The provider action may have run, but its durable receipt could not be finalized. Do not retry until the external outcome is verified.");
  }
  return safeStep;
}
