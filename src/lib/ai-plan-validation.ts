export interface AIPlanCandidate { id: string; kind: string; }
export interface ValidatedAIPlan { defIds: string[]; rationale: string; }

/** Treat model output as untrusted input before it reaches workflow construction. */
export function validateAIPlan(responseText: string, candidates: readonly AIPlanCandidate[]): ValidatedAIPlan | null {
  const start = responseText.indexOf("{");
  const end = responseText.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(responseText.slice(start, end + 1)); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record["defIds"])) return null;
  const candidateById = new Map<string, AIPlanCandidate>();
  for (const candidate of candidates) {
    if (typeof candidate.id !== "string" || !candidate.id || candidateById.has(candidate.id)) return null;
    candidateById.set(candidate.id, candidate);
  }
  const rawIds = record["defIds"];
  if (rawIds.length < 3 || rawIds.length > 8) return null;
  if (!rawIds.every((id) => typeof id === "string" && candidateById.has(id))) return null;
  const defIds = rawIds as string[];
  if (new Set(defIds).size !== defIds.length) return null;
  const triggerCount = defIds.filter((id) => candidateById.get(id)?.kind === "trigger").length;
  if (triggerCount !== 1 || candidateById.get(defIds[0]!)?.kind !== "trigger") return null;
  // A trigger plus reasoning-only steps is not a complete automation. Require a real action or user-visible outcome.
  const hasOutcome = defIds.some((id) => {
    const kind = candidateById.get(id)?.kind;
    return kind === "action" || kind === "output";
  });
  if (!hasOutcome) return null;
  const rationale = typeof record["rationale"] === "string" ? record["rationale"].trim().slice(0, 280) : "";
  return { defIds, rationale };
}