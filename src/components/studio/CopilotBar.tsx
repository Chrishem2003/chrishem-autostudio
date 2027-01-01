import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useServerFn } from "@tanstack/react-start";
import { composeFlow } from "@/lib/copilot.functions";
import { candidatesFor, nextPlanClarification, planFromIntent, planReadiness, type Plan } from "@/lib/intent";
import { NODES } from "@/lib/automation-catalog";
import { assessWorkflowPreflight } from "@/lib/workflow-preflight";
import { assessWorkflowGovernance, insertRecommendedApprovalSteps } from "@/lib/workflow-governance";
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
  const { user } = useAuth();
  const [intent, setIntent] = useState("");
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const compose = useServerFn(composeFlow);

  const run = async (text: string) => {
    const value = text.trim();
    if (value.length < 3 || busy) return;
    const fallback = planFromIntent(value, vertical);
    if (!user) {
      setPlan({ ...fallback, notes: [...fallback.notes, "Sign in to use AI-assisted composition. You can still create and edit this draft with the offline planner."] });
      return;
    }
    setBusy(true);
    try {
      const res = await compose({ data: { intent: value, vertical, candidates: candidatesFor(value) } });
      if (res.ok && res.defIds.length) {
        setPlan({
          intent: value,
          source: "ai",
          notes: [res.rationale].filter(Boolean),
          steps: res.defIds.map((defId) => ({
            defId,
            name: NODES[defId]?.label ?? defId,
            config: fallback.steps.find((s) => s.defId === defId)?.config ?? {},
            reason: NODES[defId]?.summary ?? "",
          })),
        });
      } else {
        setPlan({ ...fallback, notes: [...fallback.notes, res.error ?? "AI unavailable; using the offline planner."] });
      }
    } catch {
      setPlan({ ...fallback, notes: [...fallback.notes, "AI planner unavailable; a local fallback plan was created."] });
    } finally {
      setBusy(false);
    }
  };

  const readiness = plan ? planReadiness(plan) : null;
  const preflight = plan ? assessWorkflowPreflight(plan) : null;
  const governance = plan ? assessWorkflowGovernance(plan) : null;
  const clarification = plan ? nextPlanClarification(plan) : null;
  const answerClarification = (value: string) => {
    if (!plan || !clarification || !value.trim()) return;
    setPlan({ ...plan, steps: plan.steps.map((step, index) => index === clarification.stepIndex ? { ...step, config: { ...step.config, [clarification.fieldKey]: value.trim() } } : step) });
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
                Add draft to {flowName ? (flowName.length > 18 ? `${flowName.slice(0, 18)}…` : flowName) : "this flow"}
              </button>
              <button
                onClick={() => {
                  onApply(plan, "new");
                  setPlan(null);
                }}
                className="rounded-md border border-primary/60 bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary"
              >
                Create draft canvas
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
          {governance ? (
            <div className="mt-3 rounded-md border border-border bg-card px-2.5 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-foreground">Safety & cost review</span>
                <span className="text-[10px] text-muted-foreground">{governance.externalActions} external action(s) · ~{governance.estimatedCredits} estimated credit(s)</span>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">Credits are a planning estimate, not a price quote. Final charges are based on successfully completed billable actions.</p>
              {governance.findings.some((finding) => finding.code === "approval_gate_missing") ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPlan({ ...plan, steps: insertRecommendedApprovalSteps(plan.steps) })}
                    className="rounded-md border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary transition-colors hover:bg-primary/15"
                  >
                    Insert recommended approval step
                  </button>
                  <span className="text-[10px] text-muted-foreground">Edits this draft only; review and configure the approval step before activation.</span>
                </div>
              ) : null}
              {governance.findings.length ? (
                <ul className="mt-2 space-y-2">
                  {governance.findings.map((finding, index) => (
                    <li key={finding.code + finding.stepIndex + index} className="border-t border-border/70 pt-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={cn("rounded px-1.5 py-0.5 font-semibold uppercase", finding.severity === "critical" ? "bg-destructive/10 text-destructive" : finding.severity === "high" ? "bg-amber-500/10 text-amber-700" : "bg-muted text-muted-foreground")}>{finding.severity}</span>
                        <span className="font-semibold text-foreground">{finding.title}</span>
                        <span className="text-muted-foreground">· {plan.steps[finding.stepIndex]?.name}</span>
                      </div>
                      <p className="mt-1 text-muted-foreground">{finding.detail}</p>
                      <p className="mt-1 text-foreground/80">Recommended: {finding.recommendation}</p>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-2 text-[11px] text-emerald-700">No elevated external-action risks detected in this draft.</p>}
              <p className="mt-2 text-[10px] text-muted-foreground">This assessment is advisory. It does not replace server-side permissions, connector checks, or the live execution approval process.</p>
            </div>
          ) : null}
          {readiness ? (
            <div className="mt-3 rounded-md border border-border bg-card px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                <span className="font-semibold text-foreground">Setup check</span>
                <span className="text-muted-foreground">
                  {readiness.readySteps} of {plan.steps.length} steps configured
                </span>
                {readiness.totalRequiredFields > 0 ? (
                  <span className="font-medium text-amber-600">
                    {readiness.totalRequiredFields} fields need your input
                  </span>
                ) : (
                  <span className="font-medium text-emerald-600">No required fields missing</span>
                )}
              </div>
              {clarification ? (
                <div className="mt-2 rounded-md border border-primary/30 bg-primary/5 p-2.5">
                  <p className="text-[11px] font-semibold text-foreground">Next setup question</p>
                  <p className="mt-1 text-xs text-foreground">{clarification.question}</p>
                  {clarification.type === "select" ? (
                    <select defaultValue="" onChange={(event) => answerClarification(event.target.value)} className="mt-2 w-full rounded-md border border-input bg-surface-raised px-2.5 py-2 text-xs">
                      <option value="" disabled>Select {clarification.fieldLabel.toLowerCase()}</option>
                      {clarification.options.map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  ) : clarification.type === "textarea" ? (
                    <textarea key={clarification.stepIndex + "-" + clarification.fieldKey} placeholder={clarification.placeholder ?? clarification.fieldLabel} onBlur={(event) => answerClarification(event.target.value)} rows={2} className="mt-2 w-full rounded-md border border-input bg-surface-raised px-2.5 py-2 text-xs" />
                  ) : (
                    <input key={clarification.stepIndex + "-" + clarification.fieldKey} placeholder={clarification.placeholder ?? clarification.fieldLabel} onBlur={(event) => answerClarification(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") answerClarification(event.currentTarget.value); }} className="mt-2 w-full rounded-md border border-input bg-surface-raised px-2.5 py-2 text-xs" />
                  )}
                  <p className="mt-1 text-[10px] text-muted-foreground">Your answer updates this draft only. Continue with the next question; nothing is sent or activated.</p>
                </div>
              ) : null}
              {preflight ? (
                <div className="mt-2 rounded-md border border-border bg-card px-2.5 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-foreground">Capability preflight</span>
                    <span className="text-[10px] text-muted-foreground">{preflight.externalSteps} external step(s) · {preflight.blockedCount} gate(s) unresolved</span>
                  </div>
                  {preflight.steps.filter((item) => item.connectionEvidence === "not_checked").length > 0 ? (
                    <ul className="mt-2 space-y-2">
                      {preflight.steps.filter((item) => item.connectionEvidence === "not_checked").map((item) => (
                        <li key={item.stepIndex} className="border-t border-border/70 pt-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-foreground">{item.stepName}</span>
                            <span className={cn("rounded px-1.5 py-0.5 font-semibold", item.status === "runtime_blocked" || item.status === "catalog_only" || item.status === "invalid_configuration" ? "bg-destructive/10 text-destructive" : "bg-amber-500/10 text-amber-700")}>{item.label}</span>
                          </div>
                          <p className="mt-1 text-muted-foreground">{item.detail}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-[11px] text-muted-foreground">No third-party connector actions in this draft.</p>
                  )}
                  <p className="mt-2 text-[10px] text-muted-foreground">This is a local capability and configuration check. Connected-account status has not been queried, and no provider credentials or live actions were tested.</p>
                </div>
              ) : null}
              {readiness.needsSetup.length > 0 ? (
                <ul className="mt-1.5 space-y-1 text-[11px] text-muted-foreground">
                  {readiness.needsSetup.map((item) => (
                    <li key={item.stepName}>
                      <span className="font-medium text-foreground">{item.stepName}:</span>{" "}
                      {item.fields.join(", ")}
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-1.5 text-[10px] text-muted-foreground">
                Add this as a draft, complete the settings and connector checks, then run a test. Nothing is activated by generating a plan.
              </p>
            </div>
          ) : null}
          {plan.notes.length ? (
            <p className="mt-2 text-[11px] text-muted-foreground">{plan.notes.join(" ")}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
