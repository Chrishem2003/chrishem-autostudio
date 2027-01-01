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
    const approvalBefore = approvalIndexes.some((index) => index < stepIndex);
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
        "The current draft has no earlier human-approval step protecting this action.",
        "Insert and configure a Human approval step before this action. This recommendation does not itself enforce approval.",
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
  let approvalSeen = false;

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    if (step.defId === "logic.approval") approvalSeen = true;
    if (missingApprovalIndexes.has(index) && !approvalSeen) {
      result.push({
        defId: "logic.approval",
        name: NODES["logic.approval"]?.label ?? "Human approval",
        config: {},
        reason: "Recommended safety gate inserted before a high-impact external action.",
      });
      approvalSeen = true;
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
