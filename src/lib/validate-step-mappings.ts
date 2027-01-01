import { NODES } from "@/lib/automation-catalog";
import { getConnectorActionForNode } from "@/lib/connector-manifests";
import type { WorkflowEdge, WorkflowNode } from "@/lib/workflow";
import { AI_OUTPUT_FIELDS, isAiStep } from "@/lib/ai-steps";
import { isEventTrigger } from "@/lib/event-trigger";
import { mapFields } from "@/lib/field-mapping";

const TOKEN = /\{\{steps\.([A-Za-z0-9_-]+)\.([A-Za-z][A-Za-z0-9_]*)\}\}/g;

export interface StepMappingValidationError {
  nodeId: string;
  error: string;
}

function awaitMapFields(mapping: string | undefined): Record<string, string> {
  if (typeof mapping !== "string") return {};
  const result = mapFields(mapping);
  return result.ok ? result.fields : {};
}

function allowedMappingKeys(node: WorkflowNode): ReadonlySet<string> {
  if (node.defId === "logic.map") return new Set(["mapping"]);
  if (node.defId === "logic.filter" || node.defId === "logic.branch") return new Set(["condition"]);
  if (isAiStep(node.defId)) return new Set(["prompt", "input"]);
  if (node.defId === "action.gmail") return new Set(["subject", "body"]);
  if (node.defId === "action.http") return new Set(["body"]);
  if (node.defId === "action.slack" ||
      (node.defId.startsWith("app.") && node.defId.endsWith(".create.message"))) {
    return new Set(["message"]);
  }
  return new Set();
}

/** For each step, the steps certain to have run whenever it runs. `nodes` must be in topological order. */
export function guaranteedSteps(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): Map<string, Set<string>> {
  const guaranteed = new Map<string, Set<string>>();
  for (const node of nodes) {
    let certain = null as Set<string> | null;
    for (const edge of edges) {
      if (edge.to !== node.id) continue;
      const viaParent = new Set<string>([...(guaranteed.get(edge.from) ?? []), edge.from]);
      certain = certain ? new Set([...certain].filter((id) => viaParent.has(id))) : viaParent;
    }
    guaranteed.set(node.id, certain ?? new Set());
  }
  return guaranteed;
}

/** Validate every mapping before execution so later bad references cannot follow earlier side effects. */
export function validateStepMappings(
  nodes: readonly WorkflowNode[],
  edges?: readonly WorkflowEdge[],
): StepMappingValidationError | null {
  const priorNodes = new Map<string, WorkflowNode>();
  const guaranteed = guaranteedSteps(nodes, edges ?? []);

  for (const node of nodes) {
    const allowedKeys = allowedMappingKeys(node);
    for (const [key, rawValue] of Object.entries(node.config)) {
      if (typeof rawValue !== "string") {
        return { nodeId: node.id, error: `Step "${node.name}" has a non-text configuration value.` };
      }
      if (!rawValue.includes("{{") && !rawValue.includes("}}")) continue;
      if (!allowedKeys.has(key)) {
        return { nodeId: node.id, error: `Data mapping is not allowed for "${key}" on step "${node.name}".` };
      }

      let malformed = false;
      let invalidReference: string | null = null;
      const replaced = rawValue.replace(TOKEN, (_token, sourceId: string, field: string) => {
        const source = priorNodes.get(sourceId);
        if (!source) {
          invalidReference = `steps.${sourceId}.${field} is not an earlier step`;
          return "";
        }
        if (edges && !guaranteed.get(node.id)!.has(sourceId)) {
          invalidReference = `steps.${sourceId}.${field} may not have run on every path to this step`;
          return "";
        }
        const sourceTool = NODES[source.defId]?.tool;
        const sourceAction = getConnectorActionForNode(source.defId, sourceTool)?.action;
        const declaredOutputs = source.defId === "logic.map"
          ? ["mapped", "mappedCount", ...Object.keys((awaitMapFields(source.config["mapping"]))) ]
          : source.defId === "logic.filter" || source.defId === "logic.branch" ? ["passed"]
          : isAiStep(source.defId) ? AI_OUTPUT_FIELDS[source.defId]
          : sourceAction?.output.fields;
        // Posted field names are only known at run time; a missing one fails that step safely.
        if (!isEventTrigger(source.defId) && !declaredOutputs?.includes(field)) {
          invalidReference = `steps.${sourceId}.${field} is not a declared output`;
          return "";
        }
        return "";
      });
      if (rawValue.includes("{{") || rawValue.includes("}}")) {
        malformed = replaced.includes("{{") || replaced.includes("}}");
      }
      if (malformed) {
        return { nodeId: node.id, error: `Step "${node.name}" contains an invalid or unsupported data token.` };
      }
      if (invalidReference) {
        return { nodeId: node.id, error: `Step "${node.name}" has an invalid data mapping: ${invalidReference}.` };
      }
    }
    priorNodes.set(node.id, node);
  }
  return null;
}
