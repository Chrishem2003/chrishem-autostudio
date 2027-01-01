/** Pure: the model's proposed workflow, checked against the step catalog. */
import { AI_OUTPUT_FIELDS, isAiStep } from "./ai-steps";
import { NODES } from "./automation-catalog";
import { isEventTrigger } from "./event-trigger";

export type AiStep = { defId: string; config: Record<string, string>; after?: number; branch?: "yes" | "no" };
export type AiPlan = { steps: AiStep[]; questions: string[]; rationale: string };

export const MAX_STEPS = 10;
const MAX_VALUE = 2000;
/** Addresses a model could invent and that would send data somewhere. */
const ADDRESS = /https?:\/\/[^\s"']+|[\w.+-]+@[\w-]+\.[\w.-]+|\+?\d[\d\s-]{7,}\d/g;

export function builderPrompt(intent: string, vertical: string, ids: string[]): string {
  const catalog = ids.map((id) => {
    const def = NODES[id]!;
    const fields = def.fields.map((f) => (f.options ? `${f.key}(${f.options.join("/")})` : f.key)).join(", ");
    const output = isAiStep(id) ? ` | output: ${AI_OUTPUT_FIELDS[id].join(", ")}`
      : isEventTrigger(id) ? " | output: the posted field names, e.g. name, email, message" : "";
    return `${id} | ${def.kind} | ${def.tool} | ${def.summary} | settings: ${fields || "none"}${output}`;
  });
  return [
    `Business outcome: "${intent}"`,
    `Industry: ${vertical}`,
    "",
    "Available steps:",
    ...catalog,
    "",
    `Build the shortest reliable workflow: one trigger first, at most ${MAX_STEPS} steps, only ids above.`,
    'Fill in settings using only listed keys. To use an earlier AI step\'s output write {{steps.#N.field}}, N being its position starting at 0.',
    "Each step after the first has \"after\": the position of the step it follows. After logic.branch also give \"branch\": \"yes\" or \"no\".",
    "Never invent emails, links, phone numbers, IDs or passwords: leave them out and ask in \"questions\" (at most 4, short).",
    'Reply with JSON only: {"steps":[{"id":"","config":{},"after":0}],"questions":[],"rationale":"one short sentence"}',
  ].join("\n");
}

export function readAiPlan(reply: string, intent: string, ids: ReadonlySet<string>): AiPlan | null {
  let raw: { steps?: unknown; questions?: unknown; rationale?: unknown };
  try {
    raw = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  if (!Array.isArray(raw.steps)) return null;

  const steps: AiStep[] = [];
  const position = new Map<number, number>(); // model position -> kept position
  raw.steps.slice(0, MAX_STEPS).forEach((item, index) => {
    const { id, config, after, branch } = (item ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !ids.has(id)) return;
    const def = NODES[id]!;
    if (def.kind === "trigger" ? steps.length > 0 : steps.length === 0) return;

    const clean: Record<string, string> = {};
    for (const field of def.fields) {
      const value = (config as Record<string, unknown> | undefined)?.[field.key];
      if (typeof value !== "string" || !value.trim() || value.length > MAX_VALUE) continue;
      if (field.options && !field.options.includes(value)) continue;
      if ((value.match(ADDRESS) ?? []).some((address) => !intent.includes(address))) continue;
      clean[field.key] = value;
    }

    const step: AiStep = { defId: id, config: clean };
    if (steps.length) {
      const parent = typeof after === "number" ? position.get(after) : undefined;
      step.after = parent ?? steps.length - 1;
      if (steps[step.after]!.defId === "logic.branch") step.branch = branch === "no" ? "no" : "yes";
    }
    position.set(index, steps.length);
    steps.push(step);
  });
  if (!steps.length) return null;

  // Renumber output references to kept positions; drop settings that point at nothing earlier.
  steps.forEach((step, at) => {
    for (const [key, value] of Object.entries(step.config)) {
      let broken = false;
      const next = value.replace(/\{\{steps\.#(\d+)\./g, (_match, n: string) => {
        const target = position.get(Number(n));
        if (target === undefined || target >= at) broken = true;
        return `{{steps.#${target}.`;
      });
      if (broken) delete step.config[key];
      else step.config[key] = next;
    }
  });

  return {
    steps,
    questions: Array.isArray(raw.questions)
      ? raw.questions.filter((q): q is string => typeof q === "string" && !!q.trim()).slice(0, 4).map((q) => q.slice(0, 200))
      : [],
    rationale: typeof raw.rationale === "string" ? raw.rationale.slice(0, 300) : "",
  };
}
