import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { composeFlow } from "@/lib/copilot.functions";
import { candidatesFor, planFromIntent, type Plan } from "@/lib/intent";
import { NODES } from "@/lib/automation-catalog";
import { KIND_STYLE } from "./kind-styles";
import { cn } from "@/lib/utils";

interface Props {
  vertical: string;
  flowName?: string;
  /** Step ids already on the canvas — used for the before/after diff. */
  currentDefIds?: string[];
  onApply: (plan: Plan, mode?: "new" | "append") => void;
}

const EXAMPLES = [
  "Qualify inbound leads, run a credit check, and sync to HubSpot",
  "Every morning summarise new Notion tasks and post them to #standup",
  "When an invoice is 7 days overdue, email the client and log it",
];

export function CopilotBar({ vertical, flowName, currentDefIds = [], onApply }: Props) {
  const [intent, setIntent] = useState("");
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const compose = useServerFn(composeFlow);

  const run = async (text: string) => {
    const value = text.trim();
    if (value.length < 3 || busy) return;
    setBusy(true);
    const fallback = planFromIntent(value, vertical);
    try {
      const res = await compose({ data: { intent: value, vertical, candidateIds: candidatesFor(value).map((c) => c.id) } });
      if (res.ok) {
        setPlan({
          intent: value,
          source: "ai",
          notes: [res.plan.rationale, ...res.plan.questions.map((q) => `To finish: ${q}`)].filter(Boolean),
          steps: res.plan.steps.map((step) => ({
            ...step,
            name: NODES[step.defId]?.label ?? step.defId,
            reason: NODES[step.defId]?.summary ?? "",
          })),
        });
      } else {
        setPlan({ ...fallback, notes: [...fallback.notes, res.error] });
      }
    } catch {
      setPlan({ ...fallback, notes: [...fallback.notes, "AI planner unavailable; a local fallback plan was created."] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-primary/40 bg-card/90 p-3 backdrop-blur">
      <div className="flex items-center gap-2">
        <span className="mono-label text-primary">Copilot · describe the outcome</span>
        {busy ? <span className="text-[10px] text-muted-foreground">composing…</span> : null}
      </div>
      <textarea
        rows={2}
        value={intent}
        onChange={(e) => setIntent(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void run(intent);
        }}
        placeholder="Qualify inbound leads, run a credit check, and sync to HubSpot"
        className="mt-2 w-full resize-none rounded-lg border border-input bg-surface-raised px-3 py-2 text-sm outline-none focus:border-primary"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          onClick={() => void run(intent)}
          disabled={busy}
          className="rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          Build the pipeline
        </button>
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            onClick={() => {
              setIntent(ex);
              void run(ex);
            }}
            className="rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
          >
            {ex.length > 38 ? `${ex.slice(0, 38)}…` : ex}
          </button>
        ))}
      </div>

      {plan ? (
        <div className="mt-3 rounded-lg border border-border bg-surface-raised p-2.5">
          <div className="flex items-center gap-2">
            <span className="mono-label">
              {plan.source === "ai" ? "AI-composed pipeline" : "Composed offline"} · {plan.steps.length} steps
            </span>
            <div className="ml-auto flex items-center gap-1.5">
              <button
                onClick={() => {
                  onApply(plan, "append");
                  setPlan(null);
                }}
                className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
              >
                Add to {flowName ? (flowName.length > 18 ? `${flowName.slice(0, 18)}…` : flowName) : "this flow"}
              </button>
              <button
                onClick={() => {
                  onApply(plan, "new");
                  setPlan(null);
                }}
                className="rounded-md border border-primary/60 bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary"
              >
                Provision on new canvas
              </button>
            </div>
          </div>
          {currentDefIds.length > 0 ? (
            <p className="mt-2 text-[11px] text-muted-foreground">
              If added to this flow: <span className="text-action">
                +{plan.steps.filter((s) => !currentDefIds.includes(s.defId)).length} new
              </span>{" "}· {plan.steps.filter((s) => currentDefIds.includes(s.defId)).length} already there · {currentDefIds.length} existing steps untouched
            </p>
          ) : null}
          <ol className="mt-2 space-y-1">
            {plan.steps.map((s, i) => {
              const kind = NODES[s.defId]?.kind ?? "action";
              const isNew = !currentDefIds.includes(s.defId);
              return (
                <li key={`${s.defId}-${i}`} className="flex items-start gap-2 text-xs">
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", KIND_STYLE[kind].dot)} />
                  <span className="font-medium">{s.name}</span>
                  {s.branch ? <span className="mono-label">{s.branch === "yes" ? "if yes" : "if no"}</span> : null}
                  {currentDefIds.length > 0 ? (
                    <span className={cn("rounded px-1 text-[9px] font-semibold uppercase", isNew ? "bg-action/15 text-action" : "bg-muted text-muted-foreground")}>
                      {isNew ? "new" : "exists"}
                    </span>
                  ) : null}
                  <span className="truncate text-muted-foreground">— {s.reason}</span>
                </li>
              );
            })}
          </ol>
          {plan.notes.length ? (
            <ul className="mt-2 space-y-0.5 text-[11px] text-muted-foreground">
              {plan.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
