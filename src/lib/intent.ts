import { NODES, type NodeDef, type NodeKind } from "./automation-catalog";
import { getConnectorActionForNode } from "./connector-manifests";

export interface PlannedStep {
  defId: string;
  name: string;
  config: Record<string, string>;
  reason: string;
}

export interface Plan {
  intent: string;
  steps: PlannedStep[];
  source: "ai" | "local";
  notes: string[];
}

const STOP = new Set(
  "a an the and or of for to into from with in on at by then when if my our their your all any it this that new create make build i want need should also please".split(
    " ",
  ),
);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

function scoreDef(def: NodeDef, words: string[]): number {
  const haystack = `${def.label} ${def.tool} ${def.summary}`.toLowerCase();
  let score = 0;
  for (const w of words) {
    if (haystack.includes(w)) score += w.length > 5 ? 3 : 2;
    if (def.tool.toLowerCase() === w) score += 6;
    if (def.label.toLowerCase().startsWith(w)) score += 2;
  }
  return score;
}

/** Keep the AI planner honest: catalog-only app actions are not offered as executable choices. */
function plannerNodes(): NodeDef[] {
  return Object.values(NODES).filter((def) => {
    if (def.kind === "trigger") {
      return def.id === "trigger.manual" || def.id === "trigger.schedule";
    }
    const external = def.kind === "action" || def.id.startsWith("app.") || def.id.startsWith("apptrigger.");
    return !external || Boolean(getConnectorActionForNode(def.id, def.tool));
  });
}

const KIND_SEQUENCE: NodeKind[] = ["trigger", "logic", "ai", "action", "output"];

const HINTS: Array<{ test: RegExp; defId: string; reason: string }> = [
  { test: /\bschedule|every (day|hour|week|morning)|daily|nightly|cron\b/, defId: "trigger.schedule", reason: "Recurring wording implies a schedule trigger." },
  { test: /\bonly if|if |when .* is|qualif|threshold|above|below\b/, defId: "logic.filter", reason: "Conditional wording adds a filter gate." },
  { test: /\bclassif|categor|route|triage\b/, defId: "ai.classify", reason: "Routing wording adds AI classification." },
  { test: /\bextract|parse|pull fields|read the\b/, defId: "ai.extract", reason: "Field extraction wording adds an AI extractor." },
  { test: /\bsummar|digest|brief\b/, defId: "ai.summarize", reason: "Summary wording adds an AI summarizer." },
  { test: /\bapprov|sign-?off|review by\b/, defId: "logic.approval", reason: "Sign-off wording inserts a human approval step." },
  { test: /\bwait|delay|after \d+\b/, defId: "logic.delay", reason: "Timing wording inserts a wait." },
];

function pick(id: string): NodeDef | undefined {
  return NODES[id];
}

/** Deterministic, offline pipeline composer used directly and as the AI fallback. */
export function planFromIntent(intent: string, vertical?: string): Plan {
  const words = tokens(intent);
  const notes: string[] = [];
  const chosen: PlannedStep[] = [];
  const used = new Set<string>();

  const add = (defId: string, reason: string) => {
    const def = pick(defId);
    if (!def || used.has(defId)) return;
    used.add(defId);
    chosen.push({ defId, name: def.label, config: seedConfig(def, intent), reason });
  };

  for (const h of HINTS) if (h.test.test(intent.toLowerCase())) add(h.defId, h.reason);
  if (/\b(webhook|inbound|email arrives|email received|inbox|notion page|database row)\b/i.test(intent)) {
    notes.push("The requested event-based trigger is not yet available for live execution. This draft uses a supported manual or schedule trigger until that connector has a reviewed live trigger adapter.");
  }

  const ranked = plannerNodes()
    .map((def) => ({ def, score: scoreDef(def, words) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);

  const byKind = (kind: NodeKind, limit: number) =>
    ranked.filter((r) => r.def.kind === kind).slice(0, limit);

  if (!chosen.some((s) => NODES[s.defId]?.kind === "trigger")) {
    const t = byKind("trigger", 1)[0];
    add(t ? t.def.id : "trigger.manual", t ? `"${t.def.tool}" matched your wording.` : "Default supported manual trigger.");
  }
  for (const r of byKind("ai", 2)) add(r.def.id, `AI step matching "${r.def.tool}".`);
  for (const r of byKind("action", 4)) add(r.def.id, `Detected the ${r.def.tool} tool in your request.`);
  for (const r of byKind("output", 1)) add(r.def.id, "Closing step to report the result.");

  if (chosen.length < 3) {
    add("ai.classify", "Added a reasoning step so the flow can decide.");
    add("output.log", "Added an audit log so every run is traceable.");
    notes.push("Your description was short — mention the exact tools to get a tighter pipeline.");
  }

  const ordered = chosen
    .slice()
    .sort((a, b) => KIND_SEQUENCE.indexOf(NODES[a.defId]!.kind) - KIND_SEQUENCE.indexOf(NODES[b.defId]!.kind))
    .slice(0, 8);

  if (vertical) notes.push(`Composed for the ${vertical} section.`);
  return { intent, steps: ordered, source: "local", notes };
}

/** Pre-fill obvious config values straight from the sentence. */
function seedConfig(def: NodeDef, intent: string): Record<string, string> {
  const config: Record<string, string> = {};
  const channel = intent.match(/#([a-z0-9-_]+)/i)?.[1];
  const email = intent.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0];
  for (const f of def.fields) {
    const key = f.key.toLowerCase();
    if (channel && key.includes("channel")) config[f.key] = `#${channel}`;
    else if (email && (key.includes("email") || key.includes("to"))) config[f.key] = email;
    else if (key.includes("prompt") || key.includes("instruction")) config[f.key] = intent;
    
  }
  return config;
}

/** Compact candidate list handed to the model so the payload stays small.
 * Always include a viable start, an action, and a result step. Without these
 * anchors the AI contract validator can only reject an otherwise useful plan.
 */
export function candidatesFor(intent: string, limit = 60) {
  const words = tokens(intent);
  const ranked = plannerNodes()
    .map((def) => ({ def, score: scoreDef(def, words) }))
    .sort((a, b) => b.score - a.score);

  const capacity = Math.max(3, Math.min(80, Math.floor(limit) || 60));
  const bestOfKind = (kind: NodeKind, fallbackId: string) =>
    ranked.find(({ def }) => def.kind === kind)?.def ?? NODES[fallbackId]!;

  const required = [
    bestOfKind("trigger", "trigger.webhook"),
    bestOfKind("action", "action.http"),
    bestOfKind("output", "output.report"),
  ];
  const selected = new Map(required.map((def) => [def.id, def]));
  for (const { def } of ranked) {
    if (selected.size >= capacity) break;
    selected.set(def.id, def);
  }

  return [...selected.values()].map((def) => ({
    id: def.id,
    label: def.label,
    kind: def.kind,
    tool: def.tool,
    summary: def.summary,
  }));
}


export interface PlanReadiness {
  readySteps: number;
  needsSetup: Array<{ stepName: string; fields: string[] }>;
  totalRequiredFields: number;
}

/** Identify configuration still needed before a generated flow can be safely tested. */
export function planReadiness(plan: Plan): PlanReadiness {
  const needsSetup = plan.steps.flatMap((step) => {
    const def = NODES[step.defId];
    if (!def) return [{ stepName: step.name, fields: ["Unknown step definition"] }];
    const missing = def.fields
      .filter((field) => {
        const value = step.config[field.key]?.trim();
        return !value || /^\{\{.*\}\}$/.test(value);
      })
      .map((field) => field.label);
    return missing.length ? [{ stepName: step.name, fields: missing }] : [];
  });
  return {
    readySteps: plan.steps.length - needsSetup.length,
    needsSetup,
    totalRequiredFields: needsSetup.reduce((total, item) => total + item.fields.length, 0),
  };
}

export interface PlanClarification { stepIndex: number; stepName: string; fieldKey: string; fieldLabel: string; question: string; placeholder?: string; type: "text" | "textarea" | "select"; options: string[]; }

/** Return the first actionable question needed to configure a generated plan. */
export function nextPlanClarification(plan: Plan): PlanClarification | null {
  for (let stepIndex = 0; stepIndex < plan.steps.length; stepIndex += 1) {
    const step = plan.steps[stepIndex]!;
    const def = NODES[step.defId];
    if (!def) continue;
    const field = def.fields.find((candidate) => {
      const value = step.config[candidate.key]?.trim();
      return !value || /^\{\{.*\}\}$/.test(value);
    });
    if (!field) continue;
    return { stepIndex, stepName: step.name, fieldKey: field.key, fieldLabel: field.label, question: "What should I use for " + field.label.toLowerCase() + " in " + step.name + "?", ...(field.placeholder ? { placeholder: field.placeholder } : {}), type: field.type ?? "text", options: field.options ?? [] };
  }
  return null;
}
