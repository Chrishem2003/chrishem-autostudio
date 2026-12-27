import type { PriorStepOutputs, SafeStepOutputValue } from "@/lib/runtime-data-mapping";

const TOKEN = /\{\{steps\.([A-Za-z0-9_-]+)\.([A-Za-z][A-Za-z0-9_]*)\}\}/g;

/**
 * Replaces step tokens in a condition with placeholders and returns their values
 * separately. Substituting the text directly would let an incoming email or
 * model reply such as `x == x` rewrite the expression being evaluated.
 */
export function bindConditionTokens(
  source: string,
  priorOutputs: PriorStepOutputs,
):
  | { ok: true; condition: string; values: Record<string, SafeStepOutputValue> }
  | { ok: false; error: string } {
  const values: Record<string, SafeStepOutputValue> = {};
  let missing: string | null = null;
  let index = 0;
  const condition = source.replace(TOKEN, (_match, nodeId: string, field: string) => {
    const output = Object.prototype.hasOwnProperty.call(priorOutputs, nodeId) ? priorOutputs[nodeId] : undefined;
    if (!output || !Object.prototype.hasOwnProperty.call(output, field)) {
      missing = `steps.${nodeId}.${field}`;
      return "";
    }
    const name = `__ref${index++}__`;
    values[name] = output[field]!;
    return name;
  });
  if (missing) return { ok: false, error: `Missing or unsupported step output "${missing}".` };
  if (condition.includes("{{") || condition.includes("}}")) {
    return { ok: false, error: "The condition contains an invalid or unsupported data token." };
  }
  return { ok: true, condition, values };
}
