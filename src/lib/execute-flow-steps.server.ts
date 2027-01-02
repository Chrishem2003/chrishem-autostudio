import { executeStepSafely } from "@/lib/execute-step-safely.server";
import { classifyExecutionOutcome } from "@/lib/execution-outcome";
import { executeStep, type ExecutionMode, type ExecutedStep } from "@/lib/execute-step.server";
import type { WorkflowEdge, WorkflowNode } from "@/lib/workflow";
import { isEventTrigger, triggerFields } from "@/lib/event-trigger";
import { APPROVAL_STEP } from "@/lib/approvals";
import { bindConditionTokens } from "@/lib/condition-binding";
import { resolveStepConfig, type SafeStepOutput } from "@/lib/runtime-data-mapping";
import { guaranteedSteps, validateStepMappings } from "@/lib/validate-step-mappings";
import { sanitizeStepOutputs } from "@/lib/safe-step-outputs";

export interface StepIntent { id: string; }
export type BranchOutcome = "yes" | "no" | "stop" | "all";
export interface ResumeState {
  completed: { nodeId: string; outcome: BranchOutcome; outputs?: SafeStepOutput }[];
}
export interface ExecuteFlowStepsInput {
  /** Steps in execution order. */
  nodes: WorkflowNode[];
  /** Graph links. Omit to run `nodes` as one straight chain. */
  edges?: readonly WorkflowEdge[];
  flowName: string;
  userId: string;
  mode: ExecutionMode;
  startedAtMs: number;
  maxRuntimeMs: number;
  execute?: typeof executeStep;
  /** Data posted to the flow's incoming link, if that is what started it. */
  triggerData?: unknown;
  /** Steps already finished before a pause. They are restored, never run again. */
  resume?: ResumeState;
  /** The approval step the owner has just approved. Any other approval step pauses. */
  approvedNodeId?: string;
  persistIntent: (node: WorkflowNode, index: number) => Promise<StepIntent | null>;
  persistOutcome: (intentId: string, step: ExecutedStep, outcomeState: ReturnType<typeof classifyExecutionOutcome>) => Promise<boolean>;
  onUnexpectedError?: (node: WorkflowNode, error: unknown) => void;
  onPersistenceError?: (stage: "intent" | "outcome", node: WorkflowNode) => void;
}
export interface ExecuteFlowStepsResult {
  steps: ExecutedStep[];
  failed: boolean;
  /** Set when a live run stopped at an approval step and needs a decision. */
  paused?: { node: WorkflowNode; state: ResumeState };
}

/** Shared graph traversal with full-flow mapping validation before any executor is called. */
export async function executeFlowSteps(input: ExecuteFlowStepsInput): Promise<ExecuteFlowStepsResult> {
  const steps: ExecutedStep[] = [];
  const priorOutputs: Record<string, SafeStepOutput> = Object.create(null) as Record<string, SafeStepOutput>;

  const edges: readonly WorkflowEdge[] = input.edges ?? input.nodes.slice(1).map((node, i) => ({
    id: `chain-${i}`, from: input.nodes[i]!.id, to: node.id,
  }));
  // Steps that ran and succeeded, mapped to the branch outcome they chose.
  const completed = new Map<string, "yes" | "no" | "stop" | "all" | "preview">();
  const isReached = (nodeId: string) => {
    const inbound = edges.filter((edge) => edge.to === nodeId);
    if (inbound.length === 0) return true;
    return inbound.some((edge) => {
      const outcome = completed.get(edge.from);
      return outcome === "all" || outcome === "preview" || (outcome !== undefined && outcome === edge.branch);
    });
  };

  for (const done of input.resume?.completed ?? []) {
    completed.set(done.nodeId, done.outcome);
    if (done.outputs) priorOutputs[done.nodeId] = done.outputs;
  }

  const guaranteed = guaranteedSteps(input.nodes, edges);
  const mappingError = validateStepMappings(input.nodes, edges);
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

  for (let index = 0; index < input.nodes.length; index++) {
    const node = input.nodes[index]!;
    if (steps.some((step) => step.status === "failed")) break;
    if (completed.has(node.id) || !isReached(node.id)) continue;

    const isApproval = node.defId === APPROVAL_STEP && input.mode === "live";
    if (isApproval && input.approvedNodeId !== node.id) {
      const state: ResumeState = { completed: [...completed].map(([nodeId, outcome]) => ({
        nodeId, outcome: outcome as BranchOutcome,
        ...(priorOutputs[nodeId] ? { outputs: priorOutputs[nodeId] } : {}),
      })) };
      return { steps, failed: false, paused: { node, state } };
    }

    let intent: StepIntent | null;
    try { intent = await input.persistIntent(node, index); } catch { intent = null; }
    if (!intent) {
      input.onPersistenceError?.("intent", node);
      steps.push({ nodeId: node.id, label: node.name.slice(0, 160), status: "failed", ms: 0,
        detail: "Could not persist the step intent. No action was attempted; remaining steps were halted." });
      break;
    }

    let step: ExecutedStep;
    if (Date.now() - input.startedAtMs >= input.maxRuntimeMs) {
      step = { nodeId: node.id, label: node.name.slice(0, 160), status: "failed", ms: 0,
        detail: "The flow exceeded its execution budget. No action was attempted for this step; remaining steps were halted." };
    } else if (isApproval) {
      step = { nodeId: node.id, label: node.name.slice(0, 160), status: "success", ms: 0, detail: "Approved by the flow owner." };
    } else {
      const isCondition = node.defId === "logic.filter" || node.defId === "logic.branch";
      // Condition tokens are bound as opaque values so upstream text can never
      // be parsed as part of the expression.
      const bound = isCondition ? bindConditionTokens(node.config["condition"] ?? "", priorOutputs) : null;
      const resolution = bound
        ? bound.ok
          ? { ok: true as const, config: { ...node.config, condition: bound.condition } }
          : bound
        : resolveStepConfig(node.config, priorOutputs);
      if (!resolution.ok) {
        step = { nodeId: node.id, label: node.name.slice(0, 160), status: "failed", ms: 0,
          detail: `Data mapping failed before the external action: ${resolution.error} No action was attempted.` };
      } else {
        step = await executeStepSafely({
          node: { ...node, config: resolution.config },
          flowName: input.flowName, userId: input.userId, mode: input.mode,
          values: Object.assign(Object.create(null) as Record<string, string | number | boolean>, ...input.nodes.filter((n) => guaranteed.get(node.id)!.has(n.id)).map((n) => priorOutputs[n.id] ?? {}), bound?.ok ? bound.values : {}),
          ...(input.execute ? { execute: input.execute } : {}),
          onUnexpectedError: (error) => input.onUnexpectedError?.(node, error),
        });
      }
    }

    if (step.status === "success" && isEventTrigger(node.defId)) step = { ...step, outputs: triggerFields(input.triggerData) };
    step = sanitizeStepOutputs(node, step);
    const outcomeState = classifyExecutionOutcome(step.status, step.detail);
    let persisted = false;
    try { persisted = await input.persistOutcome(intent.id, step, outcomeState); } catch { persisted = false; }
    if (!persisted) {
      input.onPersistenceError?.("outcome", node);
      steps.push({ ...step, status: "failed", detail: "The step outcome could not be safely recorded. Verify external effects before retrying." });
      break;
    }
    steps.push(step);
    if (step.status === "success" && step.outputs) priorOutputs[node.id] = step.outputs;
    // A preview evaluates nothing, so it shows every path.
    if (step.status === "dry_run") completed.set(node.id, "preview");
    if (step.status === "success") {
      const passed = step.outputs?.["passed"];
      completed.set(node.id,
        node.defId === "logic.branch" ? (passed === true ? "yes" : passed === false ? "no" : "stop")
        : node.defId === "logic.filter" && passed === false ? "stop"
        : "all");
    }
  }

  return { steps, failed: steps.some((step) => step.status === "failed") };
}
