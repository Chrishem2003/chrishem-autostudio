/**
 * Commercial usage policy for workflow automation.
 *
 * Credits are charged for successful billable actions only. Triggers,
 * conditions, formatting and other control-flow nodes are excluded. This
 * module estimates/reserves a maximum before execution; settlement uses the
 * measured successful billable actions and releases unused reservation.
 */

export type AutomationPlanCode = "free" | "creator" | "pro" | "business" | "enterprise";
export type BillingCycleStatus = "trialing" | "active" | "past_due" | "canceled" | "paused";

export interface AutomationPlan {
  code: AutomationPlanCode;
  monthlyPriceMinor: number;
  includedCredits: number;
  maxActiveWorkflows: number;
  maxRunsPerDay: number;
  maxConcurrentRuns: number;
  features: readonly string[];
}

export const AUTOMATION_PLANS: Readonly<Record<AutomationPlanCode, AutomationPlan>> = {
  free: {
    code: "free", monthlyPriceMinor: 0, includedCredits: 100,
    maxActiveWorkflows: 3, maxRunsPerDay: 25, maxConcurrentRuns: 1,
    features: ["visual_builder", "manual_runs", "basic_templates"],
  },
  creator: {
    code: "creator", monthlyPriceMinor: 900, includedCredits: 1_000,
    maxActiveWorkflows: 20, maxRunsPerDay: 250, maxConcurrentRuns: 2,
    features: ["visual_builder", "manual_runs", "scheduled_runs", "templates"],
  },
  pro: {
    code: "pro", monthlyPriceMinor: 2_900, includedCredits: 5_000,
    maxActiveWorkflows: 100, maxRunsPerDay: 2_000, maxConcurrentRuns: 5,
    features: ["visual_builder", "manual_runs", "scheduled_runs", "webhooks", "ai_builder", "run_replay"],
  },
  business: {
    code: "business", monthlyPriceMinor: 7_900, includedCredits: 20_000,
    maxActiveWorkflows: 500, maxRunsPerDay: 10_000, maxConcurrentRuns: 20,
    features: ["visual_builder", "manual_runs", "scheduled_runs", "webhooks", "ai_builder", "run_replay", "approvals", "analytics", "team_workspaces"],
  },
  enterprise: {
    code: "enterprise", monthlyPriceMinor: 0, includedCredits: 100_000,
    maxActiveWorkflows: 10_000, maxRunsPerDay: 100_000, maxConcurrentRuns: 100,
    features: ["visual_builder", "manual_runs", "scheduled_runs", "webhooks", "ai_builder", "run_replay", "approvals", "analytics", "team_workspaces", "sso", "audit_export", "priority_support"],
  },
};

export type BillableActionKind = "external_action" | "ai_generation" | "premium_connector" | "trigger" | "condition" | "transform" | "delay" | "approval";

export interface BillableAction {
  kind: BillableActionKind;
  /** Successful executions only. Failed attempts never become billable units. */
  successful: boolean;
  /** Explicit multiplier supplied by a trusted server-side provider policy. */
  creditWeight?: number;
}

const BILLABLE_KINDS = new Set<BillableActionKind>([
  "external_action", "ai_generation", "premium_connector",
]);

export function creditsForSuccessfulActions(actions: readonly BillableAction[]): number {
  return actions.reduce((total, action) => {
    if (!action.successful || !BILLABLE_KINDS.has(action.kind)) return total;
    const weight = action.creditWeight ?? 1;
    if (!Number.isSafeInteger(weight) || weight < 1 || weight > 10_000) {
      throw new RangeError("Credit weight must be a positive safe integer no greater than 10000.");
    }
    return total + weight;
  }, 0);
}

export interface EntitlementSnapshot {
  plan: AutomationPlanCode;
  status: BillingCycleStatus;
  activeWorkflows: number;
  runsToday: number;
  concurrentRuns: number;
  availableCredits: number;
  periodEndsAt: string;
}

export type EntitlementDecision =
  | { allowed: true; remainingCredits: number; plan: AutomationPlan }
  | { allowed: false; reason: "subscription_inactive" | "workflow_limit" | "daily_run_limit" | "concurrency_limit" | "insufficient_credits" | "period_expired" };

export function checkAutomationEntitlement(
  snapshot: EntitlementSnapshot,
  requestedCredits: number,
  now = new Date(),
): EntitlementDecision {
  const plan = AUTOMATION_PLANS[snapshot.plan];
  if (!plan || !["trialing", "active"].includes(snapshot.status)) {
    return { allowed: false, reason: "subscription_inactive" };
  }
  const periodEnd = Date.parse(snapshot.periodEndsAt);
  if (!Number.isFinite(periodEnd) || periodEnd <= now.getTime()) {
    return { allowed: false, reason: "period_expired" };
  }
  if (snapshot.activeWorkflows > plan.maxActiveWorkflows) return { allowed: false, reason: "workflow_limit" };
  if (snapshot.runsToday >= plan.maxRunsPerDay) return { allowed: false, reason: "daily_run_limit" };
  if (snapshot.concurrentRuns >= plan.maxConcurrentRuns) return { allowed: false, reason: "concurrency_limit" };
  if (!Number.isSafeInteger(requestedCredits) || requestedCredits < 0 || snapshot.availableCredits < requestedCredits) {
    return { allowed: false, reason: "insufficient_credits" };
  }
  return { allowed: true, remainingCredits: snapshot.availableCredits - requestedCredits, plan };
}
