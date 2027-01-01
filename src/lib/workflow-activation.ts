import { NODES } from "@/lib/automation-catalog";
import type { Workflow } from "@/lib/workflow";

const MAX_ACTIVATION_NODES = 100;
const MAX_ACTIVATION_EDGES = 300;

/**
 * Structural checks shared by every server path that can make a workflow live.
 * Provider-specific credentials and capability checks are deliberately handled
 * separately by livePreflightError on the server.
 */
export function validateWorkflowActivationShape(flow: Pick<Workflow, "nodes" | "edges">): string[] {
  const issues: string[] = [];
  const { nodes, edges } = flow;

  if (nodes.length === 0) return ["Add a trigger and at least one working step before activating this workflow."];
  if (nodes.length > MAX_ACTIVATION_NODES) return [`This workflow has more than ${MAX_ACTIVATION_NODES} steps. Split it into smaller workflows before activation.`];
  if (edges.length > MAX_ACTIVATION_EDGES) return [`This workflow has more than ${MAX_ACTIVATION_EDGES} connections. Split it into smaller workflows before activation.`];

  const byId = new Map<string, (typeof nodes)[number]>();
  for (const node of nodes) {
    if (!node.id.trim() || byId.has(node.id)) {
      issues.push("Every workflow step must have a unique, non-empty ID.");
      continue;
    }
    byId.set(node.id, node);
    if (!NODES[node.defId]) issues.push(`"${node.name || node.defId}" uses an unknown step type.`);
  }

  const triggers = nodes.filter((node) => NODES[node.defId]?.kind === "trigger");
  if (triggers.length === 0) issues.push("Add at least one supported trigger before activation.");
  const effectful = nodes.some((node) => {
    const kind = NODES[node.defId]?.kind;
    return kind === "action" || kind === "output";
  });
  if (!effectful) issues.push("Add at least one action or output step so the workflow has an outcome.");

  const edgeIds = new Set<string>();
  const pairs = new Set<string>();
  const adjacency = new Map<string, string[]>();
  const indegree = new Map(nodes.map((node) => [node.id, 0]));
  for (const edge of edges) {
    if (!edge.id.trim() || edgeIds.has(edge.id)) {
      issues.push("Every workflow connection must have a unique, non-empty ID.");
      continue;
    }
    edgeIds.add(edge.id);
    if (!byId.has(edge.from) || !byId.has(edge.to) || edge.from === edge.to) {
      issues.push("A workflow connection points to a missing step or loops directly to itself.");
      continue;
    }
    const pair = `${edge.from}::${edge.to}`;
    if (pairs.has(pair)) {
      issues.push("Duplicate connections are not allowed.");
      continue;
    }
    pairs.add(pair);
    adjacency.set(edge.from, [...(adjacency.get(edge.from) ?? []), edge.to]);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }

  const queue = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift()!;
    visited += 1;
    for (const next of adjacency.get(id) ?? []) {
      const degree = (indegree.get(next) ?? 1) - 1;
      indegree.set(next, degree);
      if (degree === 0) queue.push(next);
    }
  }
  if (visited !== nodes.length) issues.push("This workflow contains a cycle. Remove the loop before activation.");

  const reachable = new Set(triggers.map((node) => node.id));
  const pending = [...reachable];
  while (pending.length) {
    const id = pending.shift()!;
    for (const next of adjacency.get(id) ?? []) {
      if (!reachable.has(next)) {
        reachable.add(next);
        pending.push(next);
      }
    }
  }
  if (nodes.some((node) => !reachable.has(node.id))) {
    issues.push("Every step must be connected to a trigger. Remove or connect the floating steps before activation.");
  }

  return [...new Set(issues)];
}
