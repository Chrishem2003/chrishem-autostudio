import { createFileRoute, Link } from "@tanstack/react-router";
import { money, PlanCard } from "@/components/PlanCard";
import { listPlans } from "@/lib/billing.functions";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing — Chrishem AutoStudio" },
      { name: "description", content: "Describe an automation and get it built. Simple monthly plans with AI credits included." },
    ],
  }),
  loader: () => listPlans(),
  component: Pricing,
});

function Pricing() {
  const { plans, packs } = Route.useLoaderData();
  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground">
      <div className="mx-auto max-w-5xl">
        <Link to="/" className="mono-label">← Back to studio</Link>
        <h1 className="mt-4 font-display text-3xl font-semibold">Pricing</h1>
        <p className="mt-2 text-muted-foreground">Start free. AI is included as credits, so there are no surprise bills.</p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((plan) => (
            <PlanCard key={plan.plan} plan={plan}>
              <Link to="/billing" className="block rounded-lg bg-primary py-2 text-center text-sm font-medium text-primary-foreground">
                {plan.purchasable ? `Choose ${plan.name}` : "Start free"}
              </Link>
            </PlanCard>
          ))}
        </div>
        {packs.map((p) => (
          <p key={p.pack} className="mt-6 text-sm">
            Need more AI? {p.credits.toLocaleString("en")} extra credits for {money(p.price, p.currency)}. They do not expire.
          </p>
        ))}
        <p className="mt-6 text-xs text-muted-foreground">
          AI credits are used when AI builds or runs a step; longer text uses more. Plan credits reset at each renewal.{" "}
          <Link to="/terms" className="underline">Terms</Link> · <Link to="/privacy" className="underline">Privacy</Link>
        </p>
      </div>
    </main>
  );
}
