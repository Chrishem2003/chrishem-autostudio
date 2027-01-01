import { NODES } from "./automation-catalog";
import { getConnectorActionForNode, validateConnectorActionConfig } from "./connector-manifests";

export type StepPreflightStatus = "internal" | "catalog_only" | "needs_configuration" | "invalid_configuration" | "runtime_blocked" | "verification_required" | "configured_unverified";

export interface StepPreflight {
  stepIndex: number;
  stepName: string;
  tool: string;
  status: StepPreflightStatus;
  label: string;
  detail: string;
  manifestId?: string;
  actionId?: string;
  connectionEvidence: "not_applicable" | "not_checked";
}

export interface WorkflowPreflight {
  steps: StepPreflight[];
  externalSteps: number;
  readyForTest: boolean;
  blockedCount: number;
  connectionChecksPerformed: false;
}

/**
 * Evaluate a proposed workflow against reviewed connector contracts.
 * This is a local capability/configuration check only: it never claims that
 * an account is connected or that a provider accepted a credential.
 */
export function assessWorkflowPreflight(plan: { steps: Array<{ defId: string; name: string; config: Record<string, string> }> }): WorkflowPreflight {
  const steps = plan.steps.map((step, stepIndex): StepPreflight => {
    const def = NODES[step.defId];
    const tool = def?.tool ?? step.defId;
    const resolved = getConnectorActionForNode(step.defId, tool);
    const isExternal = step.defId.startsWith("app.") || step.defId.startsWith("apptrigger.") || def?.kind === "action";

    if (!resolved) {
      if (isExternal) return { stepIndex, stepName: step.name, tool, status: "catalog_only", label: "Connector not executable", detail: "This step is present in the catalogue, but no reviewed live action contract exists. It can be designed in a draft, but cannot pass live preflight.", connectionEvidence: "not_checked" };
      return { stepIndex, stepName: step.name, tool, status: "internal", label: "Built-in step", detail: "This step does not require a third-party account connection.", connectionEvidence: "not_applicable" };
    }

    const { manifest, action } = resolved;
    const missing = action.requiredConfig.filter((key) => {
      const value = step.config[key]?.trim();
      return !value || /^\\{\\{.*\\}\\}$/.test(value);
    });
    if (missing.length) return { stepIndex, stepName: step.name, tool, status: "needs_configuration", label: "Configuration required", detail: "Complete: " + missing.join(", ") + ".", manifestId: manifest.id, actionId: action.id, connectionEvidence: "not_checked" };

    const invalid = validateConnectorActionConfig(step.defId, step.config, tool);
    if (invalid) return { stepIndex, stepName: step.name, tool, status: "invalid_configuration", label: "Configuration needs correction", detail: invalid, manifestId: manifest.id, actionId: action.id, connectionEvidence: "not_checked" };

    if (manifest.runtime === "deployment-gated") return { stepIndex, stepName: step.name, tool, status: "runtime_blocked", label: "Runtime gate is closed", detail: manifest.requiredChecks.join("; ") + ".", manifestId: manifest.id, actionId: action.id, connectionEvidence: "not_checked" };

    if (manifest.verification === "user-initiated-test-send") return { stepIndex, stepName: step.name, tool, status: "verification_required", label: "User verification required", detail: "Configuration is present, but a successful user-requested test send and a current server-stored verification are still required.", manifestId: manifest.id, actionId: action.id, connectionEvidence: "not_checked" };

    return { stepIndex, stepName: step.name, tool, status: "configured_unverified", label: "Configured; delivery unverified", detail: "Configuration preflight passed. Provider acceptance and delivery have not been verified.", manifestId: manifest.id, actionId: action.id, connectionEvidence: "not_checked" };
  });
  const external = steps.filter((step) => step.connectionEvidence === "not_checked");
  const blockedCount = external.filter((step) => step.status !== "configured_unverified").length;
  return { steps, externalSteps: external.length, readyForTest: external.length > 0 && blockedCount === 0, blockedCount, connectionChecksPerformed: false };
}

export function preflightStatusTone(status: StepPreflightStatus): "neutral" | "warning" | "danger" | "success" {
  if (status === "internal") return "neutral";
  if (status === "configured_unverified") return "warning";
  if (status === "needs_configuration" || status === "verification_required") return "warning";
  if (status === "runtime_blocked" || status === "catalog_only" || status === "invalid_configuration") return "danger";
  return "neutral";
}
