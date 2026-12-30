import type { ReactNode } from "react";
import type { BillingPlan } from "@/lib/billing.functions";

export const money = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-UG", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);

const limit = (value: number | null) => (value === null ? "Unlimited" : value.toLocaleString("en"));

export function PlanCard({ plan, children }: { plan: BillingPlan; children?: ReactNode }) {
  return (
    <div className="flex flex-col rounded-2xl border border-border bg-surface p-5">
      <h2 className="font-display text-lg font-semibold">{plan.name}</h2>
      <p className="mt-1 text-2xl font-semibold">
        {plan.price ? money(plan.price, plan.currency) : "Free"}
        {plan.price ? <span className="text-sm font-normal text-muted-foreground"> / month</span> : null}
      </p>
      <ul className="mt-4 flex-1 space-y-1.5 text-sm text-muted-foreground">
        <li>{limit(plan.liveAutomations)} live automations</li>
        <li>{limit(plan.monthlyRuns)} live runs a month</li>
        <li>{limit(plan.monthlyAiSteps)} AI steps a month</li>
        <li>{limit(plan.monthlyAiPlans)} AI-built flows a month</li>
      </ul>
      {children ? <div className="mt-5 space-y-2">{children}</div> : null}
    </div>
  );
}
