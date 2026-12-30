import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STORAGE_KEY, type Workflow } from "@/lib/workflow";
import {
  deleteAutomation,
  disconnectIntegration,
  listAutomations,
  listIntegrations,
  listRuns,
  listVersions,
  restoreVersion,
  setAutomationStatus,
  verifyIntegration,
} from "@/lib/cloud.functions";
import { explainFailure } from "@/lib/assist.functions";
import { detectConflicts } from "@/lib/conflicts";
import { cn } from "@/lib/utils";
import { setPublished } from "@/lib/gallery.functions";
import { getActionCapabilityInventory } from "@/lib/connector-manifests";

export const Route = createFileRoute("/_authenticated/workspace")({
  head: () => ({
    meta: [
      { title: "My Workspace — Chrishem AutoStudio" },
      { name: "description", content: "Your saved automations, versions, run history and connected apps." },
      { property: "og:title", content: "My Workspace — Chrishem AutoStudio" },
      { property: "og:description", content: "Your saved automations, versions, run history and connected apps." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Workspace,
});

type Section = "automations" | "runs" | "integrations";

function healthTone(h: number) {
  return h >= 80 ? "text-primary" : h >= 50 ? "text-foreground" : "text-destructive";
}

function Workspace() {
  const [section, setSection] = useState<Section>("automations");
  const { user } = Route.useRouteContext();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const signOut = async () => {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground md:flex-row">
      <aside className="w-full shrink-0 border-b border-border bg-surface p-4 md:w-56 md:border-b-0 md:border-r">
        <Link to="/" className="font-display text-sm font-semibold">Chrishem AutoStudio</Link>
        <nav className="mt-4 flex flex-wrap gap-1 text-sm md:mt-6 md:block md:space-y-1">
          {(
            [
              ["automations", "My Automations"],
              ["runs", "Run History"],
              ["integrations", "Integrations"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} onClick={() => setSection(id)}
              className={cn("min-w-0 flex-1 rounded-lg px-3 py-2 text-left md:block md:w-full md:flex-none", section === id ? "bg-surface-raised text-foreground" : "text-muted-foreground hover:text-foreground")}>
              {label}
            </button>
          ))}
          <Link to="/marketplace" className="block rounded-lg px-3 py-2 text-muted-foreground hover:text-foreground">Templates</Link>
        </nav>
        <div className="mt-10 text-xs text-muted-foreground">
          <p className="truncate">{user.email}</p>
          <button onClick={signOut} className="mt-2 text-primary">Sign out</button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-xl font-semibold">
            {section === "automations" ? "My Automations" : section === "runs" ? "Run History" : "Integrations"}
          </h1>
          <Link to="/" className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">+ New Automation</Link>
        </div>
        {section === "automations" && <Automations />}
        {section === "runs" && <Runs />}
        {section === "integrations" && <Integrations />}
      </main>
    </div>
  );
}

function Automations() {
  const list = useServerFn(listAutomations);
  const del = useServerFn(deleteAutomation);
  const status = useServerFn(setAutomationStatus);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["automations"], queryFn: () => list() });
  const refresh = () => qc.invalidateQueries({ queryKey: ["automations"] });

  const share = useServerFn(setPublished);
  const openInStudio = (flow: Workflow, cloudId: string) => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const local = raw ? (JSON.parse(raw) as Workflow[]) : [];
      const next = [{ ...flow, cloudId }, ...local.filter((w) => w.id !== flow.id)];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch { /* ignore */ }
    navigate({ to: "/" });
  };

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (q.error) return <p className="text-sm text-destructive">Couldn't load your automations. <button onClick={() => q.refetch()} className="underline">Try again</button></p>;
  const rows = q.data ?? [];
  if (!rows.length)
    return (
      <div className="rounded-2xl border border-dashed border-border p-10 text-center">
        <p className="font-display text-lg">No saved automations yet</p>
        <p className="mt-1 text-sm text-muted-foreground">Describe what you want in the studio, then press “Save to cloud”.</p>
        <Link to="/" className="mt-4 inline-block rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground">Open the studio</Link>
      </div>
    );

  const conflicts = detectConflicts(rows.map((a) => ({ name: a.name, flow: a.flow, status: a.status })));
  return (
    <>
    {conflicts.length > 0 && (
      <div className="mb-4 space-y-1 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm">
        <p className="font-medium">Possible conflicts between your flows</p>
        {conflicts.map((c) => (
          <p key={c.tool} className="text-xs text-muted-foreground"><span className="text-foreground">{c.flows.join(" + ")}</span> — {c.detail}</p>
        ))}
      </div>
    )}
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((a) => (
        <div key={a.id} className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-medium">{a.name}</p>
              <p className="mono-label">v{a.version} · {a.status} · {a.flow?.nodes.length ?? 0} steps</p>
            </div>
            <span className={cn("rounded-md border border-border px-2 py-0.5 text-xs font-semibold", healthTone(a.healthScore))}>{a.healthScore}</span>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Updated {new Date(a.updatedAt).toLocaleString()}{a.lastRunAt ? ` · last run ${new Date(a.lastRunAt).toLocaleString()}` : ""}
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {a.flow && <button onClick={() => openInStudio(a.flow!, a.id)} className="rounded-md bg-primary px-2 py-1 text-primary-foreground">Open</button>}
            <button onClick={async () => { await status({ data: { automationId: a.id, status: a.status === "live" ? "paused" : "live" } }); refresh(); }}
              className="rounded-md border border-border px-2 py-1">{a.status === "live" ? "Pause" : "Go live"}</button>
            <button onClick={async () => { await share({ data: { automationId: a.id, published: true } }); alert(`“${a.name}” is now in the community gallery (steps only — no accounts or settings).`); }}
              className="rounded-md border border-border px-2 py-1">Share to gallery</button>
            <button onClick={() => setOpenId(openId === a.id ? null : a.id)} className="rounded-md border border-border px-2 py-1">History</button>
            <button onClick={async () => { if (confirm(`Delete “${a.name}”?`)) { await del({ data: { automationId: a.id } }); refresh(); } }}
              className="rounded-md border border-border px-2 py-1 text-destructive">Delete</button>
          </div>
          {openId === a.id && <Versions automationId={a.id} onRestored={refresh} />}
        </div>
      ))}
    </div>
    </>
  );
}

function Versions({ automationId, onRestored }: { automationId: string; onRestored: () => void }) {
  const list = useServerFn(listVersions);
  const restore = useServerFn(restoreVersion);
  const q = useQuery({ queryKey: ["versions", automationId], queryFn: () => list({ data: { automationId } }) });
  const m = useMutation({
    mutationFn: (versionNumber: number) => restore({ data: { automationId, versionNumber } }),
    onSuccess: () => { q.refetch(); onRestored(); },
  });
  return (
    <ul className="mt-3 max-h-48 space-y-1 overflow-auto border-t border-border pt-2 text-xs">
      {(q.data ?? []).map((v, i) => (
        <li key={v.id} className="flex items-center justify-between gap-2">
          <span>v{v.versionNumber} · {v.changeSummary ?? "Saved"} · {new Date(v.createdAt).toLocaleDateString()}</span>
          {i > 0 && <button disabled={m.isPending} onClick={() => m.mutate(v.versionNumber)} className="text-primary">Roll back</button>}
        </li>
      ))}
    </ul>
  );
}

function Runs() {
  const list = useServerFn(listRuns);
  const q = useQuery({ queryKey: ["runs"], queryFn: () => list() });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const rows = q.data ?? [];
  if (!rows.length) return <p className="text-sm text-muted-foreground">No runs yet. Save a flow, then press Run in the studio — each run is recorded here with every step.</p>;
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.id} className="rounded-xl border border-border bg-surface p-3">
          <button onClick={() => setOpen(open === r.id ? null : r.id)} className="flex w-full items-center justify-between text-left text-sm">
            <span>
              <span className={cn("mr-2 font-semibold", r.status === "failed" ? "text-destructive" : "text-primary")}>{r.status}</span>
              {r.triggerType} {r.isDryRun && "· dry run"}
            </span>
            <span className="mono-label">{new Date(r.startedAt).toLocaleString()} · {r.durationMs ?? 0}ms</span>
          </button>
          {r.queueReviewRequired && <p role="alert" className="mt-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">Queue needs review: the worker lease expired or finalization became uncertain. Verify any external effects before retrying; this warning does not change the recorded run outcome.</p>}
          {r.errorSummary && <p className="mt-1 text-xs text-destructive">{r.errorSummary}</p>}
          {(r.status === "failed" || r.status === "halted") && <ExplainFailure runId={r.id} />}
          {open === r.id && (
            <ol className="mt-2 space-y-1 border-t border-border pt-2 text-xs">
              {r.steps.map((s) => (
                <li key={s.id} className={s.outcomeState === "uncertain" ? "rounded-md border border-amber-500/40 bg-amber-500/5 p-2" : ""}>
                  <span className="font-medium">{s.label}</span> — {s.status} ({s.durationMs ?? 0}ms)
                  {s.outcomeState === "uncertain" && <span className="ml-2 font-semibold text-amber-700 dark:text-amber-300">Outcome uncertain</span>}
                  {s.errorDetail ? ` · ${s.errorDetail}` : ""}
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
    </div>
  );
}

function ExplainFailure({ runId }: { runId: string }) {
  const explain = useServerFn(explainFailure);
  const m = useMutation({ mutationFn: () => explain({ data: { runId } }) });
  return (
    <div className="mt-2 text-xs">
      {m.data ? (
        <p className="rounded-lg border border-border bg-surface-raised p-2">{m.data.explanation}</p>
      ) : (
        <button disabled={m.isPending} onClick={() => m.mutate()} className="rounded-md border border-primary/60 px-2 py-1 text-primary">
          {m.isPending ? "Looking into it…" : "Explain this failure"}
        </button>
      )}
      {m.error && <p className="mt-1 text-destructive">Couldn't explain this run. Try again.</p>}
    </div>
  );
}

function CapabilityReadiness() {
  const inventory = getActionCapabilityInventory();
  const verified = inventory.filter((item) => item.status === "user-verification-required");
  const gated = inventory.filter((item) => item.status === "deployment-gated");
  const catalogOnly = inventory.filter((item) => item.status === "catalog-only");
  const elevatedRisk = inventory.filter((item) => item.risk.level === "elevated" || item.risk.level === "blocked" || item.risk.level === "unsupported");
  const groups = [
    { title: "User verification required", items: verified, note: "Implementation exists, but user-controlled verification is required." },
    { title: "Deployment gated", items: gated, note: "A reviewed action contract exists, but hosted runtime checks still gate execution." },
    { title: "Catalogue only", items: catalogOnly, note: "Visible in the builder, but no reviewed live execution contract exists yet." },
  ];
  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold">Execution capability readiness</h2>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">A transparent view of what the runtime can substantiate. A catalogue entry or saved connection is not proof that an action is production ready.</p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-md border border-border px-2 py-1">{inventory.length} actions inventoried</span>
          <span className="rounded-md border border-border px-2 py-1">{verified.length} require verification</span>
          <span className="rounded-md border border-border px-2 py-1">{gated.length} deployment gated</span>
          <span className="rounded-md border border-border px-2 py-1">{catalogOnly.length} catalogue only</span>
          <span className="rounded-md border border-border px-2 py-1">{elevatedRisk.length} elevated / blocked risk</span>
        </div>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        {groups.map((group) => (
          <div key={group.title} className="min-w-0 rounded-xl border border-border p-3">
            <h3 className="text-sm font-semibold">{group.title} <span className="text-muted-foreground">({group.items.length})</span></h3>
            <p className="mt-1 min-h-10 text-xs text-muted-foreground">{group.note}</p>
            <ul className="mt-3 max-h-52 space-y-2 overflow-auto border-t border-border pt-3">
              {group.items.map((item) => (
                <li key={item.nodeId} className="text-xs">
                  <div className="font-medium">{item.label}</div>
                  <div className="text-muted-foreground">{item.tool} · {item.capabilityLabel}</div>
                  {item.actionId && <div className="mono-label">{item.actionId}</div>}
                  {item.dataExposure && <div className="text-muted-foreground">Data boundary: {item.dataExposure === "recipient-content" ? "Workflow content leaves AutoStudio for the configured recipient." : "Request data is sent to a user-selected destination."}</div>}
                  {item.reversibility && <div className="text-muted-foreground">Reversal: {item.reversibility === "not-reversible-by-autostudio" ? "AutoStudio cannot recall or undo the external action." : "Reversal depends on the destination provider and its API."}</div>}
                  <div className="mt-1 font-medium">{item.risk.label}</div>
                  <div className="text-muted-foreground">{item.risk.reason}</div>
                  {item.risk.humanReviewRecommended && <div className="mt-1 text-amber-700 dark:text-amber-300">Human review recommended before live use</div>}
                  {item.requiredChecks.length > 0 && <div className="mt-1 text-muted-foreground">Checks: {item.requiredChecks.join(", ")}</div>}
                </li>
              ))}
              {!group.items.length && <li className="text-xs text-muted-foreground">None currently recorded.</li>}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">These are source-contract statuses, not live provider health checks or hosted staging acceptance. Do not enable a gated action until its own verification succeeds.</p>
    </section>
  );
}

function Integrations() {
  const list = useServerFn(listIntegrations);
  const verify = useServerFn(verifyIntegration);
  const disc = useServerFn(disconnectIntegration);
  const q = useQuery({ queryKey: ["integrations"], queryFn: () => list() });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const rows = q.data ?? [];
  const STALE = 6 * 3600_000;
  const stale = rows.filter((i) => i.status !== "connected" || !i.lastVerifiedAt || Date.now() - new Date(i.lastVerifiedAt).getTime() > STALE);
  return (
    <div className="space-y-3">
    <CapabilityReadiness />
    {!rows.length && <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">No apps connected yet. Connect an app from the studio Accounts tab.</p>}
    {stale.length > 0 && (
      <div className="rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-sm">
        {stale.length} connection{stale.length === 1 ? "" : "s"} haven't been checked in 6+ hours ({stale.map((i) => i.provider).join(", ")}). Check them now so scheduled flows don't fail silently.
        <button onClick={async () => { for (const i of stale) await verify({ data: { integrationId: i.id } }); q.refetch(); }} className="ml-2 rounded-md border border-border px-2 py-0.5 text-xs">Check all now</button>
      </div>
    )}
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((i) => (
        <div key={i.id} className="rounded-xl border border-border bg-surface p-4">
          <p className="font-medium">{i.provider}</p>
          <p className="mono-label">
            {i.status === "connected" ? "Connected" : i.status} · verified {i.lastVerifiedAt ? new Date(i.lastVerifiedAt).toLocaleString() : "never"}
          </p>
          {i.scopes.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Permissions: {i.scopes.join(", ")}</p>}
          <div className="mt-3 flex gap-2 text-xs">
            <button onClick={async () => { await verify({ data: { integrationId: i.id } }); q.refetch(); }} className="rounded-md border border-border px-2 py-1">Test connection</button>
            <button onClick={async () => { const r = await disc({ data: { integrationId: i.id } }); if (r.paused.length) alert(`Paused because they use ${i.provider}: ${r.paused.join(", ")}. Reconnect ${i.provider} and press "Go live" to resume.`); q.refetch(); }} className="rounded-md border border-border px-2 py-1 text-destructive">Disconnect</button>
          </div>
        </div>
      ))}
    </div>
    </div>
  );
}
