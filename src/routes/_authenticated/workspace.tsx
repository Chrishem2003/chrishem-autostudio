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
import { createPaddleCustomerPortalSession, getCustomerBillingSnapshot } from "@/lib/billing.functions";
import { buildRecoveryQueue } from "@/lib/execution-recovery-center";
import { decideExecutionApproval, listExecutionApprovals } from "@/lib/approval.functions";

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

type Section = "automations" | "runs" | "recovery" | "approvals" | "integrations" | "billing";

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
              ["recovery", "Recovery Center"],
              ["approvals", "Approvals"],
              ["integrations", "Integrations"],
              ["billing", "Plan & Usage"],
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
            {section === "automations" ? "My Automations" : section === "runs" ? "Run History" : section === "recovery" ? "Recovery Center" : section === "approvals" ? "Approval Inbox" : section === "integrations" ? "Integrations" : "Plan & Usage"}
          </h1>
          <Link to="/" className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">+ New Automation</Link>
        </div>
        {section === "automations" && <Automations />}
        {section === "runs" && <Runs />}
        {section === "recovery" && <RecoveryCenter />}
        {section === "approvals" && <ApprovalInbox />}
        {section === "integrations" && <Integrations />}
        {section === "billing" && <Billing />}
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

function RecoveryCenter() {
  const list = useServerFn(listRuns);
  const q = useQuery({ queryKey: ["runs"], queryFn: () => list(), refetchInterval: 30_000 });
  const items = buildRecoveryQueue(q.data ?? []);

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading recovery evidence…</p>;
  if (q.error) return <p className="text-sm text-destructive">Couldn't load recovery evidence. <button onClick={() => q.refetch()} className="underline">Try again</button></p>;

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="font-medium">Safe recovery queue</p>
        <p className="mt-1 text-sm text-muted-foreground">
          This view identifies interrupted runs and uncertain external outcomes from your recent run history.
          It is read-only: it will not retry actions or resume workflows.
        </p>
        <div className="mt-3 flex flex-wrap gap-4 text-sm">
          <span><strong className="text-destructive">{items.filter((item) => item.severity === "critical").length}</strong> uncertain external outcomes</span>
          <span><strong>{items.filter((item) => item.category === "worker_lease_review").length}</strong> worker interruptions</span>
        </div>
      </div>
      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <p className="font-medium">No recovery cases in recent run history</p>
          <p className="mt-1 text-sm text-muted-foreground">Cases appear here when a run needs review or an external action outcome is uncertain.</p>
        </div>
      ) : items.map((item) => (
        <article key={item.id} className="rounded-xl border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={cn("rounded-md border px-2 py-1 text-xs font-semibold", item.severity === "critical" ? "border-destructive/50 text-destructive" : "border-amber-500/50 text-amber-700 dark:text-amber-300")}>
                {item.severity === "critical" ? "Verify before retry" : "Review required"}
              </span>
              <span className="mono-label">{item.status}</span>
            </div>
            <span className="mono-label">{new Date(item.startedAt).toLocaleString()}</span>
          </div>
          <h2 className="mt-3 font-semibold">{item.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{item.explanation}</p>
          {item.affectedSteps.length > 0 && (
            <div className="mt-3">
              <p className="mono-label">Affected steps</p>
              <ul className="mt-1 list-inside list-disc text-sm">{item.affectedSteps.map((step, index) => <li key={index}>{step}</li>)}</ul>
            </div>
          )}
          {item.errorSummary && <p className="mt-3 rounded-lg bg-muted/50 p-2 text-xs">{item.errorSummary}</p>}
          <p className="mt-3 text-xs text-muted-foreground">Run reference: {item.id}</p>
        </article>
      ))}
    </section>
  );
}

function ApprovalInbox() {
  const list = useServerFn(listExecutionApprovals);
  const decide = useServerFn(decideExecutionApproval);
  const qc = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const q = useQuery({ queryKey: ["execution-approvals"], queryFn: () => list(), refetchInterval: 30_000 });
  const mutation = useMutation({
    mutationFn: (input: { approvalId: string; decision: "approved" | "rejected"; reason?: string }) => decide({ data: input }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["execution-approvals"] });
    },
  });

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading assigned approvals…</p>;
  if (q.error) return <p className="text-sm text-destructive">Couldn't load the approval inbox. <button onClick={() => q.refetch()} className="underline">Try again</button></p>;
  const requests = q.data ?? [];

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="font-medium">Human review queue</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Decisions are authenticated, time-limited and recorded in an append-only audit trail. Approving a request records authorization only; it does not restart a workflow or repeat an external action.
        </p>
        <p className="mt-3 text-sm"><strong>{requests.length}</strong> pending request{requests.length === 1 ? "" : "s"} assigned to you</p>
      </div>
      {requests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <p className="font-medium">No pending approvals</p>
          <p className="mt-1 text-sm text-muted-foreground">New requests assigned to your account will appear here.</p>
        </div>
      ) : requests.map((request) => {
        const expired = new Date(request.expiresAt).getTime() <= Date.now();
        return (
          <article key={request.id} className="rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono-label">Step {request.stepIndex + 1} · {request.status}</span>
              <span className={cn("text-xs", expired ? "text-destructive" : "text-muted-foreground")}>
                {expired ? "Expired" : `Expires ${new Date(request.expiresAt).toLocaleString()}`}
              </span>
            </div>
            <h2 className="mt-2 font-semibold">{request.title}</h2>
            <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{request.summary}</p>
            <p className="mt-3 text-xs text-muted-foreground">Automation {request.automationId} · Request {request.id}</p>
            {mutation.isError && mutation.variables?.approvalId === request.id && (
              <p className="mt-2 text-xs text-destructive">{mutation.error.message}</p>
            )}
            <div className="mt-4 space-y-2">
              <label className="block text-xs font-medium text-muted-foreground" htmlFor={`approval-reason-${request.id}`}>Rejection reason (required to reject)</label>
              <textarea
                id={`approval-reason-${request.id}`}
                value={reasons[request.id] ?? ""}
                onChange={(event) => setReasons((current) => ({ ...current, [request.id]: event.target.value }))}
                maxLength={2000}
                rows={2}
                placeholder="Explain why this request should not proceed…"
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                disabled={expired || mutation.isPending}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  disabled={expired || mutation.isPending}
                  onClick={() => mutation.mutate({ approvalId: request.id, decision: "approved" })}
                  className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                >Approve request</button>
                <button
                  disabled={expired || mutation.isPending || !(reasons[request.id] ?? "").trim()}
                  onClick={() => mutation.mutate({ approvalId: request.id, decision: "rejected", reason: (reasons[request.id] ?? "").trim() })}
                  className="rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50"
                >Reject with reason</button>
              </div>
            </div>
          </article>
        );
      })}
    </section>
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

function Integrations() {
  const list = useServerFn(listIntegrations);
  const verify = useServerFn(verifyIntegration);
  const disc = useServerFn(disconnectIntegration);
  const q = useQuery({ queryKey: ["integrations"], queryFn: () => list() });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const rows = q.data ?? [];
  if (!rows.length) return <p className="text-sm text-muted-foreground">No apps connected yet. Open a flow's Accounts tab in the studio to connect the apps it needs.</p>;
  const STALE = 6 * 3600_000;
  const stale = rows.filter((i) => i.status !== "connected" || !i.lastVerifiedAt || Date.now() - new Date(i.lastVerifiedAt).getTime() > STALE);
  return (
    <div className="space-y-3">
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


function Billing() {
  const createPortal = useServerFn(createPaddleCustomerPortalSession);
  const portalMutation = useMutation({
    mutationFn: () => createPortal(),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const load = useServerFn(getCustomerBillingSnapshot);
  const q = useQuery({ queryKey: ["customer-billing"], queryFn: () => load(), staleTime: 30_000 });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading your plan and usage…</p>;
  if (q.error) return <div className="rounded-xl border border-destructive/40 p-4 text-sm"><p>Billing information is temporarily unavailable.</p><button onClick={() => q.refetch()} className="mt-2 underline">Try again</button></div>;
  const snapshot = q.data!;
  const account = snapshot.account;
  const usage = snapshot.usage;
  const credits = account?.available_credits ?? 0;
  const reserved = account?.reserved_credits ?? 0;
  const plan = snapshot.plan;
  const date = (value: string) => new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const money = (minor: number) => minor === 0 ? "Custom / free" : new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(minor / 100);
  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Current plan</p>
            <h2 className="mt-1 font-display text-2xl font-semibold capitalize">{account?.plan_code ?? "Free"}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{account?.subscription_status?.replace("_", " ") ?? "Account setup pending"} · {plan ? money(plan.monthlyPriceMinor) : "No billing record"}</p>
          </div>
          <span className="rounded-full border border-border px-3 py-1 text-xs font-medium capitalize">{account?.subscription_status ?? "not provisioned"}</span>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">Billing period: {date(usage.periodStart)} – {date(usage.periodEnd)}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={portalMutation.isPending}
            onClick={() => portalMutation.mutate()}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
          >
            {portalMutation.isPending ? "Opening secure billing…" : "Manage billing & invoices"}
          </button>
          <span className="text-xs text-muted-foreground">Secure Paddle-hosted portal. Available after a verified Paddle subscription is linked.</span>
        </div>
        {portalMutation.isError && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {portalMutation.error instanceof Error ? portalMutation.error.message : "The billing portal could not be opened."}
          </p>
        )}
      </section>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs text-muted-foreground">Available credits</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{credits.toLocaleString()}</p><p className="mt-1 text-xs text-muted-foreground">Ready for eligible runs</p></div>
        <div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs text-muted-foreground">Reserved credits</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{reserved.toLocaleString()}</p><p className="mt-1 text-xs text-muted-foreground">Held for in-progress or reviewable work</p></div>
        <div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs text-muted-foreground">Credits consumed</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{usage.creditsConsumed.toLocaleString()}</p><p className="mt-1 text-xs text-muted-foreground">Settled credit ledger entries this period</p></div>
        <div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs text-muted-foreground">Runs this period</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{usage.runs.toLocaleString()}</p><p className="mt-1 text-xs text-muted-foreground">{usage.successfulRuns} successful · {usage.failedRuns} failed</p></div>
        <div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs text-muted-foreground">Run success rate</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{usage.successRatePercent.toFixed(1)}%</p><p className="mt-1 text-xs text-muted-foreground">From recorded live run outcomes</p></div>
        <div className="rounded-xl border border-border bg-surface p-4"><p className="text-xs text-muted-foreground">Average run duration</p><p className="mt-1 font-display text-2xl font-semibold tabular-nums">{(usage.averageDurationMs / 1000).toFixed(1)}s</p><p className="mt-1 text-xs text-muted-foreground">{usage.attemptedSteps.toLocaleString()} attempted · {usage.successfulSteps.toLocaleString()} successful steps</p></div>
      </section>

      {plan && <section className="rounded-xl border border-border bg-surface p-5">
        <h3 className="font-semibold">Plan capacity</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div><p className="text-xs text-muted-foreground">Active workflows</p><p className="mt-1 text-lg font-semibold">{plan.maxActiveWorkflows.toLocaleString()}</p></div>
          <div><p className="text-xs text-muted-foreground">Runs per day</p><p className="mt-1 text-lg font-semibold">{plan.maxRunsPerDay.toLocaleString()}</p></div>
          <div><p className="text-xs text-muted-foreground">Concurrent runs</p><p className="mt-1 text-lg font-semibold">{plan.maxConcurrentRuns.toLocaleString()}</p></div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">These are the configured plan ceilings. Actual capacity is enforced before live workflow actions begin.</p>
      </section>}

      <section className="rounded-xl border border-border bg-surface p-5">
        <h3 className="font-semibold">Recent usage</h3>
        {snapshot.recent.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No metered workflow runs have been recorded in this billing period yet.</p> : (
          <div className="mt-3 divide-y divide-border">
            {snapshot.recent.map((run, index) => <div key={run.createdAt + index} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div><span className={cn("font-medium capitalize", run.status === "failed" ? "text-destructive" : "text-primary")}>{run.status}</span><span className="ml-2 text-muted-foreground">{run.trigger} · {run.steps} steps</span><p className="mt-1 text-xs text-muted-foreground">{new Date(run.createdAt).toLocaleString()}</p></div>
              <span className="text-xs text-muted-foreground">{(run.durationMs / 1000).toFixed(1)}s</span>
            </div>)}
          </div>
        )}
      </section>
    </div>
  );
}
