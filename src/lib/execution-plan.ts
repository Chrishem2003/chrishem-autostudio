import type { Workflow, WorkflowEdge, WorkflowNode } from "@/lib/workflow";
import { guaranteedSteps, validateStepMappings } from "@/lib/validate-step-mappings";

export interface ExecutionPlan {
  /** Steps in a deterministic order where every step follows all of its inputs. */
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  error: null;
}

export interface InvalidExecutionPlan {
  nodes: [];
  edges: [];
  error: string;
}

export type ExecutionPlanResult = ExecutionPlan | InvalidExecutionPlan;

const invalid = (error: string): InvalidExecutionPlan => ({ nodes: [], edges: [], error });

/**
 * Build the execution order for the live engine.
 *
 * Accepts one trigger and any acyclic graph reachable from it: Branch steps with
 * yes/no links, fan-out, and joins. Parallel paths run one after another, never
 * concurrently. Loops are rejected.
 */
export function planExecution(flow: Pick<Workflow, "nodes" | "edges">): ExecutionPlanResult {
  const { nodes, edges } = flow;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return invalid("Add at least one step before running this flow.");
  }
  if (!Array.isArray(edges)) {
    return invalid("The flow connections are invalid. Reopen the builder and save the flow again.");
  }

  const byId = new Map<string, WorkflowNode>();
  for (const node of nodes) {
    if (!node || typeof node.id !== "string" || !node.id.trim() || byId.has(node.id)) {
      return invalid("The flow contains a missing or duplicate step ID.");
    }
    if (typeof node.defId !== "string" || !node.defId.trim() ||
        typeof node.name !== "string" || !node.name.trim() ||
        !node.config || typeof node.config !== "object" || Array.isArray(node.config)) {
      return invalid("A flow step is malformed. Reopen the builder and save the flow again.");
    }
    if (Object.entries(node.config).some(([key, value]) =>
      typeof key !== "string" || !key.trim() || typeof value !== "string"
    )) {
      return invalid("A flow step contains invalid configuration values. Reopen the builder and save the flow again.");
    }
    byId.set(node.id, node);
  }

  const outgoing = new Map(nodes.map((node) => [node.id, [] as string[]]));
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  const edgeKeys = new Set<string>();
  const edgeIds = new Set<string>();
  for (const edge of edges) {
    if (!edge || typeof edge.from !== "string" || typeof edge.to !== "string" ||
        typeof edge.id !== "string" || !edge.id.trim() ||
        !byId.has(edge.from) || !byId.has(edge.to) || edge.from === edge.to) {
      return invalid("The flow contains an invalid connection. Fix the canvas links before running.");
    }
    if (edgeIds.has(edge.id)) {
      return invalid("The flow contains duplicate connection IDs. Reopen the builder and save the flow again.");
    }
    edgeIds.add(edge.id);
    const fromBranch = byId.get(edge.from)!.defId === "logic.branch";
    if (fromBranch ? edge.branch !== "yes" && edge.branch !== "no" : edge.branch !== undefined) {
      return invalid("Every link leaving a Branch step must be marked Yes or No, and only Branch links can be marked.");
    }
    const key = `${edge.from}\u0000${edge.to}`;
    if (edgeKeys.has(key)) {
      return invalid("The flow contains a duplicate connection. Remove the duplicate link before running.");
    }
    edgeKeys.add(key);
    outgoing.get(edge.from)!.push(edge.to);
    incoming.set(edge.to, incoming.get(edge.to)! + 1);
  }

  if (nodes.filter((node) => node.defId.startsWith("trigger.")).length !== 1) {
    return invalid("Live execution currently requires exactly one trigger per flow.");
  }
  const roots = nodes.filter((node) => incoming.get(node.id) === 0);
  if (roots.length !== 1 || !roots[0]!.defId.startsWith("trigger.")) {
    return invalid("The flow must start with one trigger and every step must be connected to it.");
  }

  // Kahn's algorithm. With a single root, visiting every node proves that the
  // graph is both acyclic and fully reachable from the trigger.
  const ordered: WorkflowNode[] = [];
  const queue: string[] = [roots[0]!.id];
  while (queue.length) {
    const id = queue.shift()!;
    ordered.push(byId.get(id)!);
    for (const next of outgoing.get(id)!) {
      const left = incoming.get(next)! - 1;
      incoming.set(next, left);
      if (left === 0) queue.push(next);
    }
  }
  if (ordered.length !== nodes.length) {
    return invalid("The flow contains a cycle. Remove the loop before running it.");
  }

  // A join runs when any input is live, so a Filter on only some inputs would
  // not actually gate it. Refuse rather than send something the user filtered out.
  const guaranteed = guaranteedSteps(ordered, edges);
  const ancestors = new Map<string, Set<string>>();
  for (const node of ordered) {
    const inbound = edges.filter((edge) => edge.to === node.id);
    const all = new Set(inbound.flatMap((edge) => [...ancestors.get(edge.from)!, edge.from]));
    ancestors.set(node.id, all);
    if (inbound.length > 1 && [...all].some((id) => byId.get(id)!.defId === "logic.filter" && !guaranteed.get(node.id)!.has(id))) {
      return invalid(`"${node.name}" joins paths where only some pass through a Filter. Give each path its own final step, or move the Filter before the split.`);
    }
  }

  const mappingError = validateStepMappings(ordered, edges);
  if (mappingError) return invalid(mappingError.error);

  return { nodes: ordered, edges, error: null };
}
