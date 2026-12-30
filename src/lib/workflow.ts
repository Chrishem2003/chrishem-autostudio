import { NODES, TEMPLATES, VERTICALS } from "./automation-catalog";

export interface WorkflowNode {
  id: string;
  defId: string;
  x: number;
  y: number;
  name: string;
  config: Record<string, string>;
}

export interface WorkflowEdge {
  id: string;
  from: string;
  to: string;
  /** Which outcome of a Branch step this link follows. Unset for every other step. */
  branch?: "yes" | "no" | undefined;
}

export interface Workflow {
  id: string;
  name: string;
  vertical: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  live: boolean;
  updatedAt: number;
  /** Cloud automation id once saved to the backend. */
  cloudId?: string | undefined;
}

/** Builds a link; links out of a Branch step take Yes first, then No. */
export function makeEdge(
  from: WorkflowNode,
  toId: string,
  existing: readonly WorkflowEdge[],
): WorkflowEdge {
  const edge: WorkflowEdge = { id: uid("e"), from: from.id, to: toId };
  if (from.defId === "logic.branch") {
    edge.branch = existing.some((e) => e.from === from.id && e.branch === "yes") ? "no" : "yes";
  }
  return edge;
}

export interface RunStep {
  nodeId: string;
  label: string;
  status: "ok" | "skipped" | "failed";
  ms: number;
  detail: string;
}

export const STORAGE_KEY = "automation-studio-v1";

let counter = 0;
export function uid(prefix: string) {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}`;
}

export function makeNode(defId: string, x: number, y: number): WorkflowNode {
  const def = NODES[defId]!;
  return { id: uid("n"), defId, x, y, name: def.label, config: {} };
}

export function workflowFromTemplate(templateId: string): Workflow {
  const tpl = TEMPLATES.find((t) => t.id === templateId)!;
  const nodes = tpl.chain.map((defId, i) =>
    makeNode(defId, 80 + (i % 3) * 300, 80 + Math.floor(i / 3) * 190),
  );
  const edges: WorkflowEdge[] = nodes.slice(1).map((n, i) => makeEdge(nodes[i]!, n.id, []));
  return {
    id: uid("wf"),
    name: tpl.name,
    vertical: tpl.vertical,
    nodes,
    edges,
    live: false,
    updatedAt: Date.now(),
  };
}

export function blankWorkflow(vertical = VERTICALS[0]!.id): Workflow {
  const trigger = makeNode("trigger.webhook", 100, 140);
  return {
    id: uid("wf"),
    name: "Untitled flow",
    vertical,
    nodes: [trigger],
    edges: [],
    live: false,
    updatedAt: Date.now(),
  };
}

/** Topologically ordered node ids starting from triggers. */
export function orderedNodes(wf: Workflow): WorkflowNode[] {
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const incoming = new Map(wf.nodes.map((n) => [n.id, 0]));
  for (const e of wf.edges) incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  const queue = wf.nodes.filter((n) => (incoming.get(n.id) ?? 0) === 0).map((n) => n.id);
  const out: WorkflowNode[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (node) out.push(node);
    for (const e of wf.edges.filter((x) => x.from === id)) {
      const left = (incoming.get(e.to) ?? 1) - 1;
      incoming.set(e.to, left);
      if (left <= 0) queue.push(e.to);
    }
  }
  for (const n of wf.nodes) if (!seen.has(n.id)) out.push(n);
  return out;
}

export interface Issue {
  level: "error" | "warn";
  message: string;
  nodeId?: string;
}

export function validate(wf: Workflow): Issue[] {
  const issues: Issue[] = [];
  const triggers = wf.nodes.filter((n) => NODES[n.defId]?.kind === "trigger");
  if (triggers.length === 0) issues.push({ level: "error", message: "Add a trigger so the flow knows when to start." });
  if (triggers.length > 1) issues.push({ level: "warn", message: "Multiple triggers will each start their own run." });
  if (wf.nodes.length > 1 && wf.edges.length === 0)
    issues.push({ level: "error", message: "Nothing is connected yet — draw a link between two steps." });
  for (const n of wf.nodes) {
    const def = NODES[n.defId];
    if (!def) continue;
    const connected = wf.edges.some((e) => e.from === n.id || e.to === n.id);
    if (wf.nodes.length > 1 && !connected)
      issues.push({ level: "warn", message: `"${n.name}" is floating and will never run.`, nodeId: n.id });
    const missing = def.fields.filter((f) => !n.config[f.key]?.trim());
    if (missing.length)
      issues.push({
        level: "warn",
        message: `"${n.name}" is missing ${missing.map((f) => f.label.toLowerCase()).join(", ")}.`,
        nodeId: n.id,
      });
  }
  return issues;
}

/**
 * Every step runs through a resilience wrapper: per-step timeout (config
 * "timeout" seconds, default 30), up to 3 attempts with exponential backoff
 * for transient failures, and a per-app circuit breaker that stops calling an
 * app after it fails repeatedly in the same run.
 */
export function simulateRun(wf: Workflow): RunStep[] {
  const order = orderedNodes(wf).filter((n) => wf.edges.some((e) => e.from === n.id || e.to === n.id) || wf.nodes.length === 1);
  let skipping = false;
  const failuresByTool: Record<string, number> = {};
  return order.map((n) => {
    const def = NODES[n.defId];
    const kind = def?.kind ?? "action";
    const tool = def?.tool ?? "tool";
    const timeoutMs = Math.max(1, Number(n.config["timeout"]) || 30) * 1000;
    const base = kind === "ai" ? 700 + Math.round(Math.random() * 900) : 40 + Math.round(Math.random() * 220);
    if (skipping) return { nodeId: n.id, label: n.name, status: "skipped" as const, ms: 0, detail: "Upstream filter stopped this branch." };
    if ((failuresByTool[tool] ?? 0) >= 3) {
      return { nodeId: n.id, label: n.name, status: "skipped" as const, ms: 0, detail: `${tool} paused — it kept failing, so new calls are held to protect your account.` };
    }
    if (n.defId === "logic.filter" && !n.config["condition"]) {
      skipping = true;
      return { nodeId: n.id, label: n.name, status: "failed" as const, ms: base, detail: "No condition set — nothing passes." };
    }
    // Transient failures (rate-limit / 5xx / timeout) on external calls.
    let ms = 0;
    let attempts = 0;
    let ok = false;
    const flaky = kind === "action" || kind === "output" ? 0.08 : 0;
    while (attempts < 3 && !ok) {
      attempts++;
      const took = Math.min(base, timeoutMs);
      ms += took + (attempts > 1 ? 250 * 2 ** (attempts - 2) : 0);
      ok = Math.random() >= flaky;
    }
    if (!ok) {
      failuresByTool[tool] = (failuresByTool[tool] ?? 0) + 1;
      return { nodeId: n.id, label: n.name, status: "failed" as const, ms, detail: `${tool} didn't respond after 3 tries (rate-limit or outage). Try again shortly.` };
    }
    const retried = attempts > 1 ? ` (succeeded on try ${attempts})` : "";
    return {
      nodeId: n.id,
      label: n.name,
      status: "ok" as const,
      ms,
      detail:
        (kind === "trigger"
          ? "Payload received (1 item)."
          : kind === "ai"
            ? "Model returned structured output."
            : kind === "logic"
              ? "1 item passed."
              : `Delivered to ${tool}.`) + retried,
    };
  });
}

export function exportForN8n(wf: Workflow) {
  return {
    name: wf.name,
    nodes: wf.nodes.map((n, i) => {
      const def = NODES[n.defId];
      return {
        id: n.id,
        name: n.name,
        type: `autostudio.${n.defId}`,
        typeVersion: 1,
        position: [Math.round(n.x), Math.round(n.y)],
        parameters: { tool: def?.tool ?? "core", ...n.config },
        notes: def?.summary ?? "",
        _order: i,
      };
    }),
    connections: wf.edges.reduce<Record<string, { main: Array<Array<{ node: string; type: string; index: number }>> }>>(
      (acc, e) => {
        const output = e.branch === "no" ? 1 : 0;
        const from = wf.nodes.find((n) => n.id === e.from);
        const to = wf.nodes.find((n) => n.id === e.to);
        if (!from || !to) return acc;
        acc[from.name] ??= { main: [[]] };
        (acc[from.name]!.main[output] ??= []).push({ node: to.name, type: "main", index: 0 });
        return acc;
      },
      {},
    ),
    settings: { executionOrder: "v1" },
    meta: { vertical: wf.vertical, generatedBy: "Automation Studio" },
  };
}

/**
 * Left-to-right layered auto-layout ("Tidy up"). Depth is the longest incoming
 * path, so every step sits to the right of everything that feeds it.
 */
export function autoLayout(wf: Workflow): Workflow {
  const COL = 300;
  const ROW = 176;
  const depth = new Map<string, number>();
  const order = orderedNodes(wf);
  for (const n of order) {
    const incoming = wf.edges.filter((e) => e.to === n.id);
    const d = incoming.length ? Math.max(...incoming.map((e) => (depth.get(e.from) ?? 0) + 1)) : 0;
    depth.set(n.id, d);
  }
  const perCol = new Map<number, number>();
  const nodes = order.map((n) => {
    const d = depth.get(n.id) ?? 0;
    const row = perCol.get(d) ?? 0;
    perCol.set(d, row + 1);
    return { ...n, x: 60 + d * COL, y: 70 + row * ROW };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return { ...wf, nodes: wf.nodes.map((n) => byId.get(n.id) ?? n), updatedAt: Date.now() };
}

/**
 * Appends unlinked steps to the end of the chain. When the flow has more than one
 * end, or ends in a Branch, the step stays unlinked: guessing a parent could make
 * it run on a path the user never chose.
 */
export function autoChain(wf: Workflow): Workflow {
  const order = orderedNodes(wf);
  const edges = [...wf.edges];
  const reached = new Set<string>();
  const reach = (id: string) => {
    if (reached.has(id)) return;
    reached.add(id);
    for (const e of edges) if (e.from === id) reach(e.to);
  };
  const start = order.find((n) => NODES[n.defId]?.kind === "trigger") ?? order[0];
  if (start) reach(start.id);
  for (const node of order) {
    if (reached.has(node.id) || edges.some((e) => e.to === node.id)) continue;
    if (NODES[node.defId]?.kind === "trigger") continue;
    const ends = order.filter((n) => reached.has(n.id) && !edges.some((e) => e.from === n.id));
    if (ends.length !== 1 || ends[0]!.defId === "logic.branch") continue;
    edges.push(makeEdge(ends[0]!, node.id, edges));
    reach(node.id);
  }
  return { ...wf, edges, updatedAt: Date.now() };
}
