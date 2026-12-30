import { NODES } from "./automation-catalog";
import { getConnectorActionForNode, validateConnectorActionConfig } from "./connector-manifests";
import { planLinearExecution } from "./execution-plan";
import { mapFields } from "./field-mapping";
import { validateFilterCondition } from "./logic-filter";
import type { RunStep, Workflow } from "./workflow";

/**
 * Deterministic, side-effect-free workflow preview.
 *
 * This is deliberately not an executor: it does not call providers, AI models,
 * credentials, DNS, or customer systems. It validates the supported graph,
 * checks local logic syntax and reviewed connector contracts, then explains
 * which runtime gates remain unverified.
 */
export function previewWorkflow(wf: Workflow): RunStep[] {
  const plan = planLinearExecution(wf);
  if (plan.error) {
    return [{
      nodeId: wf.nodes[0]?.id ?? "workflow",
      label: "Workflow preflight",
      status: "failed",
      ms: 0,
      detail: plan.error,
    }];
  }

  return plan.nodes.map((node) => {
    const definition = NODES[node.defId];
    if (!definition) {
      return {
        nodeId: node.id, label: node.name, status: "failed", ms: 0,
        detail: "This step is not present in the trusted node catalogue. No action was attempted.",
      };
    }

    if (definition.kind === "trigger") {
      const supported = node.defId === "trigger.manual" || node.defId === "trigger.schedule";
      return {
        nodeId: node.id, label: node.name, status: "preview", ms: 0,
        detail: supported
          ? "Trigger structure is recognized. Preview does not fire or schedule a trigger."
          : "Trigger is catalogue-only until its live trigger adapter is implemented. Preview did not subscribe, poll, or receive an event.",
      };
    }

    if (node.defId === "logic.filter") {
      const checked = validateFilterCondition(node.config["condition"] ?? "");
      return {
        nodeId: node.id, label: node.name, status: checked.ok ? "preview" : "failed", ms: 0,
        detail: checked.ok
          ? "Filter syntax is valid. No sample payload was supplied, so the condition was not evaluated."
          : `Filter preflight failed: ${checked.error} No action was attempted.`,
      };
    }

    if (node.defId === "logic.map") {
      const mapped = mapFields(node.config["mapping"] ?? "");
      return {
        nodeId: node.id, label: node.name, status: mapped.ok ? "preview" : "failed", ms: 0,
        detail: mapped.ok
          ? `Mapping syntax is valid for ${Object.keys(mapped.fields).length} field(s). No customer data was transformed.`
          : `Mapping preflight failed: ${mapped.error} No action was attempted.`,
      };
    }

    const connector = getConnectorActionForNode(node.defId, definition.tool);
    if (connector) {
      const configError = validateConnectorActionConfig(node.defId, node.config, definition.tool);
      if (configError) {
        return {
          nodeId: node.id, label: node.name, status: "failed", ms: 0,
          detail: `Connector preflight failed: ${configError} No external request was made.`,
        };
      }

      const { manifest, action } = connector;
      const gate = manifest.runtime === "deployment-gated"
        ? "Deployment runtime verification is still required."
        : manifest.verification === "user-initiated-test-send"
          ? "A recent user-requested test send and connection verification are still required."
          : "Provider delivery has not been verified by this preview.";
      return {
        nodeId: node.id, label: node.name, status: "preview", ms: 0,
        detail: `Reviewed action contract ${action.id}; side effect: ${action.sideEffect}; idempotency: ${action.idempotency}. ${gate} Preview sent nothing.`,
      };
    }

    return {
      nodeId: node.id, label: node.name, status: "preview", ms: 0,
      detail: `Catalogue entry only for ${definition.tool}. A reviewed live action contract is not available, so this step cannot be represented as executable. No connector or AI model was called.`,
    };
  });
}
