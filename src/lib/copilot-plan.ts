import { NODES } from "./automation-catalog";

/**
 * Validate a model-proposed plan against the server-owned node catalog and the
 * candidate set selected for this request. The model is never trusted to invent
 * capabilities or workflow structure.
 */
export function validatePlannerStepIds(
  value: unknown,
  candidateIds: readonly string[],
): string[] | null {
  if (!Array.isArray(value) || value.length < 3 || value.length > 8) return null;

  const allowed = new Set(candidateIds.filter((id) => typeof id === "string" && Object.hasOwn(NODES, id)));
  const ids: string[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    if (typeof item !== "string" || !allowed.has(item) || seen.has(item)) return null;
    if (!Object.hasOwn(NODES, item)) return null;
    seen.add(item);
    ids.push(item);
  }

  const kinds = ids.map((id) => NODES[id]!.kind);
  if (kinds[0] !== "trigger") return null;
  if (kinds.slice(1).includes("trigger")) return null;
  if (!kinds.includes("action")) return null;

  return ids;
}
