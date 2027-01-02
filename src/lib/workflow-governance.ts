import { NODES } from "./automation-catalog";

export type GovernanceSeverity = "critical" | "high" | "medium" | "info";

export interface GovernanceFinding {
  code: string;
  severity: GovernanceSeverity;
  title: string;
  detail: string;
  stepIndex: number;
  recommendation: string;
}

export interface WorkflowGovernance {
  estimatedCredits: number;
  externalActions: number;
  approvalSteps: number;
  findings: GovernanceFinding[];
  requiresHumanApproval: boolean;
  hasCriticalRisk: boolean;
}

/**
 * A conservative, explainable policy pass over a proposed workflow.
 * This is a planning aid, not an authorization or execution control. The
 * server-side entitlement, connector and execution gates remain authoritative.
 */
export function assessWorkflowGovernance(plan: {
  steps: Array<{ defId: string; name: string; config: Record<string, string> }>;
}): WorkflowGovernance {
  const findings: GovernanceFinding[] = [];
  const approvalIndexes = plan.steps.flatMap((step, index) =>
    step.defId === "logic.approval" ? [index] : [],
  );
  let externalActions = 0;
  let estimatedCredits = 0;
  let requiresHumanApproval = false;
  let hasCriticalRisk = false;

  const add = (
    stepIndex: number,
    code: string,
    severity: GovernanceSeverity,
    title: string,
    detail: string,
    recommendation: string,
  ) => findings.push({ stepIndex, code, severity, title, detail, recommendation });

  for (let stepIndex = 0; stepIndex < plan.steps.length; stepIndex += 1) {
    const step = plan.steps[stepIndex]!;
    const def = NODES[step.defId];
    const isWebhookOutput = step.defId === "output.webhook";
    const isExternalAction = step.defId.startsWith("action.") ||
      (step.defId.startsWith("app.") && step.defId.includes(".create.")) || isWebhookOutput;
    if (isExternalAction) {
      externalActions += 1;
      estimatedCredits += 1;
    }

    if (!isExternalAction) continue;

    const id = step.defId.toLowerCase();
    const method = (step.config["method"] ?? "POST").toUpperCase();
    const destructive = /(^|[._-])(delete|remove|destroy|refund|void|payout|charge)([._-]|$)/.test(id) ||
      (step.defId === "action.http" && method === "DELETE");
    const financial = /invoice|payment|payout|refund|charge/.test(id);
    const communication = /email|gmail|slack|sms|whatsapp|message/.test(id);
    const externalDataTransfer = isWebhookOutput;
    const mutatingHttp = step.defId === "action.http" && ["POST", "PUT", "PATCH", "DELETE"].includes(method);
    // A generic approval anywhere earlier in the flow is not sufficient.
    // Require a configured reviewer gate immediately before this action so
    // one approval cannot silently authorize unrelated later side effects.
    const previousStep = plan.steps[stepIndex - 1];
    const approvalBefore = previousStep?.defId === "logic.approval" &&
      Boolean(previousStep.config["approver"]?.trim());
    let stepRequiresApproval = false;

    if (destructive) {
      stepRequiresApproval = true;
      hasCriticalRisk = true;
      requiresHumanApproval = true;
      add(
        stepIndex,
        "destructive_or_irreversible",
        "critical",
        "Potentially irreversible action",
        `${step.name} may delete, refund, charge, or otherwise cause a difficult-to-reverse external change.`,
        "Keep this step disabled until its target, scope, and recovery procedure are reviewed. Add a human approval step before it.",
      );
    } else if (financial) {
      stepRequiresApproval = true;
      requiresHumanApproval = true;
      add(
        stepIndex,
        "financial_effect",
        "critical",
        "Financial side effect",
        `${step.name} may create or alter a financial obligation or transaction.`,
        "Require an authorized person to review the amount, recipient, currency, and idempotency before activation.",
      );
    } else if (externalDataTransfer) {
      stepRequiresApproval = true;
      requiresHumanApproval = true;
      add(
        stepIndex,
        "external_data_transfer",
        "high",
        "Data sent to an external endpoint",
        "This step sends workflow data outside AutoStudio to a configured webhook destination.",
        "Review the destination, authentication, and exact fields shared. Add a human approval step before activation.",
      );
    } else if (communication) {
      stepRequiresApproval = true;
      requiresHumanApproval = true;
      add(
        stepIndex,
        "external_communication",
        "high",
        "External communication",
        `${step.name} can send a message outside AutoStudio.`,
        "Review recipients, message content, and duplicate-send protection. Add a human approval step before activation.",
      );
    } else if (mutatingHttp) {
      stepRequiresApproval = true;
      requiresHumanApproval = true;
      add(
        stepIndex,
        "http_mutation",
        "high",
        "External API write",
        `${method} requests can change data in another system.`,
        "Confirm the endpoint, payload, authentication scope, and retry/idempotency behavior before activation.",
      );
    } else {
      add(
        stepIndex,
        "external_write",
        "medium",
        "External system action",
        `${def?.tool ?? "A connected app"} may change data outside AutoStudio.`,
        "Confirm the target account and fields that will be created or updated.",
      );
    }

    if (stepRequiresApproval && !approvalBefore) {
      add(
        stepIndex,
        "approval_gate_missing",
        "high",
        "Approval step not found before this action",
        "No configured Human approval step immediately precedes this action. An earlier or unconfigured approval does not scope authorization to this side effect.",
        "Insert and configure an authorized reviewer immediately before this action. This recommendation does not itself enforce approval.",
      );
    }
  }

  return {
    estimatedCredits,
    externalActions,
    approvalSteps: approvalIndexes.length,
    findings,
    requiresHumanApproval,
    hasCriticalRisk,
  };
}


export interface GovernanceDraftStep {
  defId: string;
  name: string;
  config: Record<string, string>;
  reason: string;
}

/**
 * Applies the governance review's missing-approval recommendations to a draft.
 * One approval step is inserted before the first affected action and protects
 * subsequent high-impact actions in the same linear draft. Existing steps and
 * their configuration are preserved. This is a draft-editing convenience only:
 * the normal server-side activation and execution gates remain authoritative.
 */
export function insertRecommendedApprovalSteps(
  steps: readonly {
    defId: string;
    name: string;
    config: Record<string, string>;
    reason?: string;
  }[],
): GovernanceDraftStep[] {
  const assessment = assessWorkflowGovernance({ steps: steps.map(({ defId, name, config }) => ({ defId, name, config })) });
  const missingApprovalIndexes = new Set(
    assessment.findings
      .filter((finding) => finding.code === "approval_gate_missing")
      .map((finding) => finding.stepIndex),
  );
  const result: GovernanceDraftStep[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    const previous = result[result.length - 1];
    const previousIsApproval = previous?.defId === "logic.approval";
    if (missingApprovalIndexes.has(index) && !previousIsApproval) {
      result.push({
        defId: "logic.approval",
        name: NODES["logic.approval"]?.label ?? "Human approval",
        config: {},
        reason: "Recommended scoped safety gate. Configure an authorized reviewer before activation.",
      });
    }
    result.push({
      defId: step.defId,
      name: step.name,
      config: step.config,
      reason: step.reason ?? "",
    });
  }

  return result;
}


/**
 * Live execution gate for the durable worker. Governance findings are not
 * approvals: a high-impact action without its own configured reviewer gate
 * must be rejected before a run intent or provider call is created.
 */
export function getLiveExecutionGovernanceBlocker(plan: {
  steps: Array<{ defId: string; name: string; config: Record<string, string> }>;
}, options: { approvalResume?: boolean } = {}): string | null {
  const approvalIndex = plan.steps.findIndex((step) => step.defId === "logic.approval");
  if (approvalIndex === 0) {
    return "Live execution blocked before any workflow step: an approval needs at least one step before it. No workflow step or external side effect was attempted.";
  }
  if (approvalIndex > 0 && !options.approvalResume) {
    return `Live execution blocked before any workflow step: approval node at step ${approvalIndex + 1} has no durable pause/resume continuation handler. A configured reviewer is not an execution decision. No workflow step or external side effect was attempted.`;
  }

  const missing = assessWorkflowGovernance(plan).findings.find(
    (finding) => finding.code === "approval_gate_missing",
  );
  if (!missing) return null;
  return `Live execution blocked before any workflow step: "${missing.title}" at step ${missing.stepIndex + 1}. Configure a scoped reviewer gate. No workflow step or external side effect was attempted.`;
}
