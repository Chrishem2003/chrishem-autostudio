/** Turns planned steps into canvas nodes and links. */
import type { Plan } from "./intent";
import { makeEdge, makeNode, type WorkflowEdge, type WorkflowNode } from "./workflow";

export function planGraph(plan: Plan, startX = 60, y = 110): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const nodes = plan.steps.map((s, i) => ({ ...makeNode(s.defId, startX + i * 300, y), name: s.name }));
  nodes.forEach((node, i) => {
    node.config = Object.fromEntries(
      Object.entries(plan.steps[i]!.config).map(([key, value]) => [
        key,
        value.replace(/\{\{steps\.#(\d+)\./g, (match, n: string) => {
          const source = nodes[Number(n)];
          return source ? `{{steps.${source.id}.` : match;
        }),
      ]),
    );
  });
  const edges: WorkflowEdge[] = [];
  nodes.slice(1).forEach((node, i) => {
    const step = plan.steps[i + 1]!;
    const edge = makeEdge(nodes[step.after ?? i]!, node.id, edges);
    if (step.branch) edge.branch = step.branch;
    edges.push(edge);
  });
  return { nodes, edges };
}
