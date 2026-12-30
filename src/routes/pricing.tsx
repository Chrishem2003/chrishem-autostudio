import { createFileRoute, Link } from "@tanstack/react-router";
import { PlanCard } from "@/components/PlanCard";
import { listPlans } from "@/lib/billing.functions";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing — Chrishem AutoStudio" },
      { name: "description", content: "Simple monthly plans. Pay with mobile money or card." },
    ],
  }),
  loader: () => listPlans(),
  component: Pricing,
});

function Pricing() {
  const plans = Route.useLoaderData();
  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground">
      <div className="mx-auto max-w-4xl">
        <Link to="/" className="mono-label">← Back to studio</Link>
        <h1 className="mt-4 font-display text-3xl font-semibold">Pricing</h1>
        <p className="mt-2 text-muted-foreground">Start free. Upgrade when you need more. Pay with mobile money or card.</p>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {plans.map((plan) => (
            <PlanCard key={plan.plan} plan={plan}>
              <Link to="/billing" className="block rounded-lg bg-primary py-2 text-center text-sm font-medium text-primary-foreground">
                {plan.purchasable ? `Choose ${plan.name}` : "Start free"}
              </Link>
            </PlanCard>
          ))}
        </div>
        <p className="mt-6 text-xs text-muted-foreground">
          Allowances reset on the 1st of each month (UTC). <Link to="/terms" className="underline">Terms</Link> ·{" "}
          <Link to="/privacy" className="underline">Privacy</Link>
        </p>
      </div>
    </main>
  );
}
