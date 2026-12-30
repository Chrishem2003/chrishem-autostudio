import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { money, PlanCard } from "@/components/PlanCard";
import { confirmPayment, getBillingOverview, startCheckout } from "@/lib/billing.functions";

export const Route = createFileRoute("/_authenticated/billing")({
  head: () => ({ meta: [{ title: "Billing — Chrishem AutoStudio" }] }),
  component: Billing,
});

type Overview = Awaited<ReturnType<typeof getBillingOverview>>;

function Billing() {
  const load = useServerFn(getBillingOverview);
  const checkout = useServerFn(startCheckout);
  const confirm = useServerFn(confirmPayment);
  const [data, setData] = useState<Overview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(
    () => load().then(setData).catch((e: unknown) => setMessage(e instanceof Error ? e.message : "Could not load billing.")),
    [load],
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const transactionId = params.get("transaction_id");
    const status = params.get("status");
    if (status) window.history.replaceState(null, "", "/billing");
    if (!transactionId) {
      if (status === "cancelled") setMessage("Payment cancelled. You were not charged.");
      void refresh();
      return;
    }
    setMessage("Confirming your payment…");
    confirm({ data: { transactionId } })
      .then((r) => setMessage(r.paid ? "Payment received. Thank you!" : "Payment is not confirmed yet. If money left your account, refresh in a few minutes."))
      .catch(() => setMessage("We could not confirm the payment yet. It will update automatically."))
      .finally(refresh);
  }, [confirm, refresh]);

  const buy = async (plan: string, autoRenew: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const { link } = await checkout({ data: { plan, autoRenew } });
      window.location.assign(link);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not start checkout.");
      setBusy(false);
    }
  };

  const of = (used: number, max: number | null) => `${used.toLocaleString("en")} of ${max === null ? "unlimited" : max.toLocaleString("en")}`;

  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground">
      <div className="mx-auto max-w-4xl">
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
                  {data.autoRenew ? ". To cancel, use the cancel link in your Flutterwave receipt email." : ""}
                </p>
              )}
              <ul className="mt-3 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
                <li>Live automations: {of(data.usage.liveAutomations, data.plan.liveAutomations)}</li>
                <li>Live runs this month: {of(data.usage.runs, data.plan.monthlyRuns)}</li>
                <li>AI steps this month: {of(data.usage.aiSteps, data.plan.monthlyAiSteps)}</li>
                <li>AI-built flows this month: {of(data.usage.aiPlans, data.plan.monthlyAiPlans)}</li>
              </ul>
            </section>
            <div className="mt-6 grid gap-4 md:grid-cols-3">
              {data.plans.map((plan) => (
                <PlanCard key={plan.plan} plan={plan}>
                  {plan.purchasable && plan.rank >= data.plan.rank ? (
                    <>
                      <button disabled={busy} onClick={() => buy(plan.plan, false)}
                        className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
                        Pay for one month
                      </button>
                      {plan.autoRenewAvailable && !(data.autoRenew && data.plan.plan === plan.plan) && (
                        <button disabled={busy} onClick={() => buy(plan.plan, true)}
                          className="w-full rounded-lg border border-border py-2 text-sm disabled:opacity-50">
                          Auto-renew monthly (card)
                        </button>
                      )}
                    </>
                  ) : null}
                </PlanCard>
              ))}
            </div>
            {data.payments.length > 0 && (
              <section className="mt-8">
                <h2 className="font-display text-lg font-semibold">Payments</h2>
                <ul className="mt-2 divide-y divide-border text-sm">
                  {data.payments.map((p) => (
                    <li key={p.transaction_id} className="flex justify-between py-2">
                      <span>{new Date(p.paid_at).toLocaleDateString()} · {p.plan}</span>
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
