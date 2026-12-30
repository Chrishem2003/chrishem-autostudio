import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { money, PlanCard } from "@/components/PlanCard";
import { getBillingOverview, openBillingPortal, startCheckout } from "@/lib/billing.functions";

export const Route = createFileRoute("/_authenticated/billing")({
  head: () => ({ meta: [{ title: "Billing — Chrishem AutoStudio" }] }),
  component: Billing,
});

type Overview = Awaited<ReturnType<typeof getBillingOverview>>;
type PaddleJs = {
  Environment: { set: (env: string) => void };
  Initialize: (options: { token: string; eventCallback?: (e: { name?: string }) => void }) => void;
  Checkout: { open: (options: { transactionId: string }) => void };
};

let paddle: Promise<PaddleJs> | null = null;

/** Loads Paddle.js once. It also opens a checkout by itself for ?_ptxn= links from Paddle emails. */
function loadPaddle(onPaid: () => void): Promise<PaddleJs> {
  paddle ??= new Promise<PaddleJs>((resolve, reject) => {
    const token = import.meta.env["VITE_PADDLE_CLIENT_TOKEN"] as string | undefined;
    if (!token) return reject(new Error("Payments are not set up on this deployment yet."));
    const script = document.createElement("script");
    script.src = "https://cdn.paddle.com/paddle/v2/paddle.js";
    script.onload = () => {
      const api = (window as unknown as { Paddle: PaddleJs }).Paddle;
      if (import.meta.env["VITE_PADDLE_ENV"] !== "production") api.Environment.set("sandbox");
      api.Initialize({ token, eventCallback: (e) => { if (e.name === "checkout.completed") onPaid(); } });
      resolve(api);
    };
    script.onerror = () => { paddle = null; reject(new Error("Could not load the payment window.")); };
    document.head.appendChild(script);
  });
  return paddle;
}

function Billing() {
  const load = useServerFn(getBillingOverview);
  const checkout = useServerFn(startCheckout);
  const portal = useServerFn(openBillingPortal);
  const [data, setData] = useState<Overview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown, fallback: string) => setMessage(e instanceof Error ? e.message : fallback);
  const refresh = useCallback(() => load().then(setData).catch((e: unknown) => fail(e, "Could not load billing.")), [load]);

  const onPaid = useCallback(() => {
    setMessage("Payment received. Your account updates within a minute.");
    // The signed webhook does the crediting; look again shortly.
    for (const delay of [3_000, 10_000, 30_000]) window.setTimeout(() => void refresh(), delay);
  }, [refresh]);

  useEffect(() => {
    void refresh();
    if (new URLSearchParams(window.location.search).has("_ptxn")) loadPaddle(onPaid).catch((e: unknown) => fail(e, "Could not open checkout."));
  }, [refresh, onPaid]);

  const buy = async (kind: "plan" | "pack", id: string) => {
    setBusy(true);
    setMessage(null);
    try {
      const api = await loadPaddle(onPaid);
      const { transactionId } = await checkout({ data: { kind, id } });
      api.Checkout.open({ transactionId });
    } catch (e) {
      fail(e, "Could not start checkout.");
    } finally {
      setBusy(false);
    }
  };

  const manage = async () => {
    try {
      window.location.assign((await portal()).url);
    } catch (e) {
      fail(e, "Could not open the billing portal.");
    }
  };

  const of = (used: number, max: number | null) => `${used.toLocaleString("en")} of ${max === null ? "unlimited" : max.toLocaleString("en")}`;
  const primary = "w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground disabled:opacity-50";

  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground">
      <div className="mx-auto max-w-5xl">
        <Link to="/" className="mono-label">← Back to studio</Link>
        <h1 className="mt-4 font-display text-3xl font-semibold">Billing</h1>
        {message && <p role="status" className="mt-3 rounded-lg border border-border bg-surface p-3 text-sm">{message}</p>}
        {!data ? (
          <p className="mt-6 text-muted-foreground">Loading…</p>
        ) : (
          <>
            <section className="mt-6 rounded-2xl border border-border bg-surface p-5">
              <p className="font-medium">Current plan: {data.plan.name}</p>
              {data.renewsOrEndsAt && (
                <p className="text-sm text-muted-foreground">
                  {data.autoRenew ? "Renews" : "Ends"} on {new Date(data.renewsOrEndsAt).toLocaleDateString()}
                </p>
              )}
              <ul className="mt-3 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
                <li>Live automations: {of(data.usage.liveAutomations, data.plan.liveAutomations)}</li>
                <li>Live runs this month: {of(data.usage.runs, data.plan.monthlyRuns)}</li>
                <li>AI credits from plan: {data.credits ? data.credits.plan.toLocaleString("en") : "unlimited"}</li>
                {data.credits && <li>Extra AI credits: {data.credits.topup.toLocaleString("en")}</li>}
              </ul>
              {data.canManage && (
                <button onClick={manage} className="mt-3 rounded-lg border border-border px-3 py-1.5 text-sm">
                  Cancel, update card or get invoices
                </button>
              )}
            </section>
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {data.plans.map((plan) => (
                <PlanCard key={plan.plan} plan={plan}>
                  {plan.purchasable && plan.rank > data.plan.rank ? (
                    <button disabled={busy} onClick={() => buy("plan", plan.plan)} className={primary}>
                      {data.plan.rank ? "Upgrade" : "Subscribe"}
                    </button>
                  ) : null}
                </PlanCard>
              ))}
            </div>
            {data.packs.map((p) => (
              <button key={p.pack} disabled={busy} onClick={() => buy("pack", p.pack)}
                className="mt-4 rounded-lg border border-border px-4 py-2 text-sm disabled:opacity-50">
                Buy {p.credits.toLocaleString("en")} AI credits for {money(p.price, p.currency)}
              </button>
            ))}
            {data.payments.length > 0 && (
              <section className="mt-8">
                <h2 className="font-display text-lg font-semibold">Payments</h2>
                <ul className="mt-2 divide-y divide-border text-sm">
                  {data.payments.map((p) => (
                    <li key={p.transaction_id} className="flex justify-between py-2">
                      <span>{new Date(p.paid_at).toLocaleDateString()} · {p.plan ?? "AI credits"}{p.refunded_at ? " (refunded)" : ""}</span>
                      <span>{money(Number(p.amount), p.currency)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
