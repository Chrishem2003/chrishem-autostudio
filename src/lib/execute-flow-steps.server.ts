import { executeStepSafely } from "@/lib/execute-step-safely.server";
import { classifyExecutionOutcome } from "@/lib/execution-outcome";
import { executeStep, type ExecutionMode, type ExecutedStep } from "@/lib/execute-step.server";
import type { WorkflowNode } from "@/lib/workflow";
import { resolveStepConfig, type SafeStepOutput } from "@/lib/runtime-data-mapping";
import { validateStepMappings } from "@/lib/validate-step-mappings";
import { sanitizeStepOutputs } from "@/lib/safe-step-outputs";

export interface StepIntent { id: string; }
export interface ExecuteFlowStepsInput {
  nodes: WorkflowNode[];
  /** Server-validated continuation only. Never accept this object from a browser request. */
  resume?: { nextStepIndex: number; priorOutputs: Record<string, SafeStepOutput> };
  flowName: string;
  userId: string;
  mode: ExecutionMode;
  startedAtMs: number;
  maxRuntimeMs: number;
  execute?: typeof executeStep;
  persistIntent: (node: WorkflowNode, index: number) => Promise<StepIntent | null>;
  /** Server-only hook invoked after the step intent is durable and before execution. */
  pauseBeforeExecute?: (input: {
    node: WorkflowNode;
    index: number;
    intentId: string;
    priorOutputs: Record<string, SafeStepOutput>;
  }) => Promise<boolean>;
  persistOutcome: (intentId: string, step: ExecutedStep, outcomeState: ReturnType<typeof classifyExecutionOutcome>, checkpoint?: { node: WorkflowNode; index: number; priorOutputs: Record<string, SafeStepOutput> }) => Promise<boolean>;
  onUnexpectedError?: (node: WorkflowNode, error: unknown) => void;
  onPersistenceError?: (stage: "intent" | "outcome", node: WorkflowNode) => void;
}
export interface ExecuteFlowStepsResult { steps: ExecutedStep[]; failed: boolean; paused?: boolean; }

/** Shared ordered traversal with full-flow mapping validation before any executor is called. */
export async function executeFlowSteps(input: ExecuteFlowStepsInput): Promise<ExecuteFlowStepsResult> {
  const steps: ExecutedStep[] = [];
  const priorOutputs: Record<string, SafeStepOutput> = Object.create(null) as Record<string, SafeStepOutput>;
  const resumeIndex = input.resume?.nextStepIndex ?? 0;
  if (!Number.isInteger(resumeIndex) || resumeIndex < 0 || resumeIndex > input.nodes.length) {
    throw new Error("Execution checkpoint has an invalid next-step index.");
  }
  if (input.resume) {
    const completedIds = new Set(input.nodes.slice(0, resumeIndex).map((node) => node.id));
    for (const [nodeId, output] of Object.entries(input.resume.priorOutputs)) {
      if (!completedIds.has(nodeId) || !output || typeof output !== "object" || Array.isArray(output)) {
        throw new Error("Execution checkpoint contains output for a step that has not completed.");
      }
      const safe: Record<string, string | number | boolean> = Object.create(null) as Record<string, string | number | boolean>;
      const entries = Object.entries(output);
      if (entries.length > 100) throw new Error("Execution checkpoint contains too many output fields.");
      for (const [field, value] of entries) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(field) ||
          !(typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) ||
            (typeof value === "string" && value.length <= 8_000))) {
          throw new Error("Execution checkpoint contains an unsafe prior-step output.");
        }
        safe[field] = value;
      }
      priorOutputs[nodeId] = safe;
    }
  }

  const mappingError = validateStepMappings(input.nodes);
  if (mappingError) {
    const nodeIndex = input.nodes.findIndex((node) => node.id === mappingError.nodeId);
    const node = input.nodes[nodeIndex] ?? input.nodes[0];
    if (!node) return { steps: [], failed: true };
    let intent: StepIntent | null = null;
    try { intent = await input.persistIntent(node, Math.max(0, nodeIndex)); } catch { /* fail closed */ }
    const failedStep: ExecutedStep = {
      nodeId: node.id,
      label: node.name.slice(0, 160),
      status: "failed",
      ms: 0,
      detail: `Flow mapping preflight failed before any step executed: ${mappingError.error} No external action was attempted.`,
    };
    if (!intent) {
      input.onPersistenceError?.("intent", node);
      return { steps: [failedStep], failed: true };
    }
    let persisted = false;
    try {
      persisted = await input.persistOutcome(intent.id, failedStep, "not_attempted");
    } catch { persisted = false; }
    if (!persisted) input.onPersistenceError?.("outcome", node);
    return {
      steps: [persisted ? failedStep : { ...failedStep, detail: "Mapping preflight failed and its outcome could not be safely recorded. No external action was attempted." }],
      failed: true,
    };
  }

  for (let index = resumeIndex; index < input.nodes.length; index++) {
    const node = input.nodes[index]!;
    if (steps.some((step) => step.status === "failed")) break;

    let intent: StepIntent | null;
    try { intent = await input.persistIntent(node, index); } catch { intent = null; }
    if (!intent) {
      input.onPersistenceError?.("intent", node);
      steps.push({ nodeId: node.id, label: node.name.slice(0, 160), status: "failed", ms: 0,
        detail: "Could not persist the step intent. No action was attempted; remaining steps were halted." });
      break;
    }

    if (input.pauseBeforeExecute) {
      let shouldPause = false;
      try {
        shouldPause = await input.pauseBeforeExecute({
          node,
          index,
          intentId: intent.id,
          priorOutputs: { ...priorOutputs },
        });
      } catch {
        input.onPersistenceError?.("outcome", node);
        steps.push({
          nodeId: node.id,
          label: node.name.slice(0, 160),
          status: "failed",
          ms: 0,
          detail: "The approval boundary could not be persisted or verified. No action was attempted; the flow was halted.",
        });
        break;
      }
      if (shouldPause) return { steps, failed: false, paused: true };
    }

    let step: ExecutedStep;
    if (Date.now() - input.startedAtMs >= input.maxRuntimeMs) {
      step = { nodeId: node.id, label: node.name.slice(0, 160), status: "failed", ms: 0,
        detail: "The flow exceeded its execution budget. No action was attempted for this step; remaining steps were halted." };
    } else {
      const resolution = resolveStepConfig(node.config, priorOutputs);
      if (!resolution.ok) {
        step = { nodeId: node.id, label: node.name.slice(0, 160), status: "failed", ms: 0,
          detail: `Data mapping failed before the external action: ${resolution.error} No action was attempted.` };
      } else {
        step = await executeStepSafely({
          node: { ...node, config: resolution.config },
          flowName: input.flowName, userId: input.userId, mode: input.mode,
          values: Object.assign(Object.create(null) as Record<string, string | number | boolean>, ...Object.values(priorOutputs)),
          ...(input.execute ? { execute: input.execute } : {}),
          onUnexpectedError: (error) => input.onUnexpectedError?.(node, error),
        });
      }
    }

    step = sanitizeStepOutputs(node, step);
    const outcomeState = classifyExecutionOutcome(step.status, step.detail);
    const checkpointOutputs = step.status === "success" && step.outputs
      ? { ...priorOutputs, [node.id]: step.outputs }
      : priorOutputs;
    let persisted = false;
    try {
      persisted = await input.persistOutcome(intent.id, step, outcomeState, {
        node,
        index,
        priorOutputs: checkpointOutputs,
      });
    } catch { persisted = false; }
    if (!persisted) {
      input.onPersistenceError?.("outcome", node);
      steps.push({ ...step, status: "failed", detail: "The step outcome could not be safely recorded. Verify external effects before retrying." });
      break;
    }
    steps.push(step);
    if (step.status === "success" && step.outputs) priorOutputs[node.id] = step.outputs;
    if (step.status === "success" && node.defId === "logic.filter" && step.outputs?.["passed"] === false) break;
  }

  return { steps, failed: steps.some((step) => step.status === "failed") };
}
