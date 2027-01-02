import { createHash } from "node:crypto";
import type { WorkflowEdge, WorkflowNode } from "@/lib/workflow";
import type { ResumeState } from "@/lib/execute-flow-steps.server";

export const APPROVAL_STEP = "logic.approval";

/** Fingerprint of what a flow does. Moving boxes on the canvas does not change it. */
export function flowDigest(nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): string {
  const steps = nodes
    .map((n) => [n.id, n.defId, n.name, Object.entries(n.config).sort(([a], [b]) => (a < b ? -1 : 1))])
    .sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
  const links = edges.map((e) => `${e.from}>${e.to}:${e.branch ?? ""}`).sort();
  return createHash("sha256").update(JSON.stringify([steps, links])).digest("hex");
}

const OUTCOMES = new Set(["yes", "no", "stop", "all"]);

/** Reads stored pause state; anything unexpected is refused rather than guessed. */
export function parseResumeState(value: unknown): ResumeState | null {
  const completed = (value as { completed?: unknown } | null)?.completed;
  if (!Array.isArray(completed)) return null;
  const valid = completed.every((entry) => {
    const e = entry as { nodeId?: unknown; outcome?: unknown; outputs?: unknown };
    return typeof e?.nodeId === "string" && typeof e.outcome === "string" && OUTCOMES.has(e.outcome)
      && (e.outputs === undefined || (typeof e.outputs === "object" && e.outputs !== null));
  });
  return valid ? { completed: completed as ResumeState["completed"] } : null;
}
