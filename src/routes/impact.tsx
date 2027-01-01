import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteNav } from "@/routes/marketplace";
import { impactOf, TIERS, type ImpactMetrics } from "@/lib/impact";
import { STORAGE_KEY, workflowFromTemplate, type Workflow } from "@/lib/workflow";

export const Route = createFileRoute("/impact")({
  head: () => ({
    meta: [
      { title: "Impact Estimates — Automation Value Model" },
      {
        name: "description",
        content:
          "Illustrative automation planning estimates. Actual run counts, customer outcomes and revenue attribution are reported separately when verified.",
      },
      { property: "og:title", content: "Impact Estimates — Automation Value Model" },
      {
        property: "og:description",
        content: "Explore indicative time and sustainability estimates without confusing projections with measured business outcomes.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ImpactPage,
});

const CARDS: { key: keyof ImpactMetrics; label: string; suffix?: string; prefix?: string }[] = [
  { key: "hoursSaved", label: "Modelled hours saved / month", suffix: " h" },
  { key: "errorsBlocked", label: "Modelled errors avoided" },
  { key: "runsPerMonth", label: "Illustrative monthly run capacity" },
  { key: "automatedSteps", label: "Configured workflow steps" },
  { key: "paperSheetsAvoided", label: "Estimated paper sheets avoided" },
  { key: "kgCo2Avoided", label: "Estimated kg CO₂ potentially avoided", suffix: " kg" },
];

function ImpactPage() {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);

  useEffect(() => {
    let loaded: Workflow[] = [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) loaded = JSON.parse(raw) as Workflow[];
    } catch {
      loaded = [];
    }
    setWorkflows(loaded.length ? loaded : [workflowFromTemplate("lead-router")]);
  }, []);

  const metrics = impactOf(workflows);
  const live = workflows.filter((w) => w.live).length;
  const format = (key: keyof ImpactMetrics) => {
    const raw = metrics[key];
    return key === "hoursSaved" || key === "kgCo2Avoided"
      ? (Math.round(raw * 10) / 10).toLocaleString()
      : Math.round(raw).toLocaleString();
  };

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteNav current="/impact" />

      <header className="border-b border-border bg-surface px-5 py-10">
        <div className="mx-auto max-w-6xl">
          <p className="mono-label">Illustrative automation impact model</p>
          <h1 className="mt-2 max-w-2xl font-display text-3xl font-semibold leading-tight sm:text-4xl">
            Understand the potential value of your automations.
          </h1>
          <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
            Based on {workflows.length} workflow{workflows.length === 1 ? "" : "s"} stored on this device, {live} currently
            marked live. These are planning estimates, not verified business outcomes or provider run counts.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CARDS.map((c) => (
            <div key={c.key} className="rounded-xl border border-border bg-card/60 p-4">
              <p className="mono-label">{c.label}</p>
              <p className="mt-1.5 font-display text-2xl font-semibold tabular-nums">
                {c.prefix ?? ""}
                {format(c.key)}
                {c.suffix ?? ""}
              </p>
            </div>
          ))}
          <div className="rounded-xl border border-action/50 bg-action/10 p-4">
            <p className="mono-label">Measurement status</p>
            <p className="mt-1.5 font-display text-lg font-semibold">Modelled estimate</p>
            <p className="mt-1 text-xs text-muted-foreground">Awaiting verified run and outcome data</p>
          </div>
        </div>

        <section className="mt-6 rounded-xl border border-border bg-surface p-4 text-sm text-muted-foreground">
          <strong className="text-foreground">How to interpret these figures:</strong> time, error and paper estimates use fixed planning assumptions. They are not measured customer savings. Revenue attribution is intentionally omitted until customers connect verified revenue events and define an attribution model. Actual ROI will be calculated from recorded workflow runs and customer-confirmed outcomes.
        </section>

        <section className="mt-10 grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="rounded-xl border border-border bg-card/50 p-5">
            <h2 className="font-display text-lg font-semibold">Estimated per-flow contribution</h2>
            <ul className="mt-3 space-y-2">
              {workflows.map((w) => {
                const m = impactOf([w]);
                const share = metrics.hoursSaved ? (m.hoursSaved / metrics.hoursSaved) * 100 : 0;
                return (
                  <li key={w.id} className="rounded-lg border border-border p-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="truncate text-sm font-semibold">{w.name}</p>
                      <span className="mono-label shrink-0">{m.hoursSaved.toLocaleString()} h</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, share)}%` }} />
                    </div>
                    <p className="mono-label mt-1.5">
                      {w.live ? "Live" : "Paused"} · {w.nodes.length} steps · {m.errorsBlocked.toLocaleString()} modelled errors avoided
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          <aside className="rounded-xl border border-action/40 bg-action/5 p-5">
            <p className="mono-label">Open-data humanitarian tier</p>
            <h2 className="mt-1 font-display text-lg font-semibold">Enterprise capacity, donated.</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Verified NGOs, public health supply chains and environmental monitoring networks run with no ceiling on
              executions, at no cost, forever.
            </p>
            <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
              {TIERS.find((t) => t.id === "humanitarian")?.perks.map((p) => <li key={p}>· {p}</li>)}
            </ul>
            <a
              href="mailto:impact@automationstudio.app?subject=Humanitarian%20tier%20application"
              className="mt-4 inline-block rounded-lg bg-action px-3 py-2 text-sm font-semibold text-background"
            >
              Apply for the tier
            </a>
          </aside>
        </section>
      </main>
    </div>
  );
}
