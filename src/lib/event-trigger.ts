/** Pure: flows started by data posted from outside (webhook or website form). */
export const isEventTrigger = (defId: string) => defId === "trigger.webhook" || defId === "trigger.form";

export const MAX_FIELDS = 50;
const MAX_VALUE = 2_000;
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Only flat, named scalar values reach later steps; everything else is dropped. */
export function triggerFields(payload: unknown): Record<string, string | number | boolean> {
  const out = Object.create(null) as Record<string, string | number | boolean>;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return out;
  for (const [key, value] of Object.entries(payload)) {
    if (Object.keys(out).length >= MAX_FIELDS) break;
    if (!FIELD.test(key)) continue;
    if (typeof value === "string") out[key] = value.slice(0, MAX_VALUE);
    else if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) out[key] = value;
  }
  return out;
}
