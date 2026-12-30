import { createHash } from "node:crypto";

function canonicalJson(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Workflow fingerprint requires valid JSON values.");
    return JSON.stringify(value);
  }
  if (typeof value !== "object") throw new Error("Workflow fingerprint requires valid JSON values.");
  if (seen.has(value)) throw new Error("Workflow fingerprint cannot include circular values.");
  seen.add(value);
  try {
    if (Array.isArray(value)) return "[" + value.map((entry) => canonicalJson(entry, seen)).join(",") + "]";
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) throw new Error("Workflow fingerprint requires plain JSON objects.");
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return "{" + keys.map((key) => {
      const entry = record[key];
      if (entry === undefined) throw new Error("Workflow fingerprint requires valid JSON values.");
      return JSON.stringify(key) + ":" + canonicalJson(entry, seen);
    }).join(",") + "}";
  } finally { seen.delete(value); }
}

/** Stable SHA-256 identity for the exact parsed workflow queued for execution. */
export function fingerprintWorkflow(workflow: unknown): string {
  const canonical = canonicalJson(workflow, new Set());
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Fail closed for legacy, malformed, or edited queued workflow requests. */
export function matchesWorkflowFingerprint(payload: unknown, workflow: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const fingerprint = (payload as Record<string, unknown>)['workflowFingerprint'];
  if (typeof fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(fingerprint)) return false;
  try { return fingerprint === fingerprintWorkflow(workflow); } catch { return false; }
}