import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { AUTOMATION_PLANS, type AutomationPlanCode, type BillingCycleStatus } from "@/lib/automation-billing";

interface BillingAccountRow {
  plan_code: AutomationPlanCode;
  subscription_status: BillingCycleStatus;
  available_credits: number;
  reserved_credits: number;
  period_started_at: string;
  period_ends_at: string;
}

export interface CustomerBillingSnapshot {
  account: BillingAccountRow | null;
  plan: ReturnType<typeof getPlanSummary> | null;
  usage: {
    runs: number;
    successfulRuns: number;
    failedRuns: number;
    attemptedSteps: number;
    successfulSteps: number;
    periodStart: string;
    periodEnd: string;
  };
  recent: Array<{
    createdAt: string;
    status: "success" | "failed";
    trigger: "manual" | "scheduled" | "webhook";
    steps: number;
    durationMs: number;
  }>;
}

function getPlanSummary(code: AutomationPlanCode) {
  const plan = AUTOMATION_PLANS[code];
  return {
    code: plan.code,
    monthlyPriceMinor: plan.monthlyPriceMinor,
    includedCredits: plan.includedCredits,
    maxActiveWorkflows: plan.maxActiveWorkflows,
    maxRunsPerDay: plan.maxRunsPerDay,
    maxConcurrentRuns: plan.maxConcurrentRuns,
    features: [...plan.features],
  };
}

/**
 * Customer-safe billing view. Reads only the authenticated user's account and
 * usage facts; never exposes ledger metadata, provider payloads, or other users.
 */
export const getCustomerBillingSnapshot = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CustomerBillingSnapshot> => {
    const db = context.supabase as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          eq: (column: string, value: string) => {
            maybeSingle: () => Promise<{ data: BillingAccountRow | null; error: { message: string } | null }>;
          };
        };
      };
    };
    const { data: account, error: accountError } = await db
      .from("automation_billing_accounts")
      .select("plan_code, subscription_status, available_credits, reserved_credits, period_started_at, period_ends_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (accountError) throw new Error("Your billing account could not be loaded.");

    const now = new Date();
    const fallbackStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const periodStart = account?.period_started_at ?? fallbackStart;
    const periodEnd = account?.period_ends_at ?? new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
    // Page through the full billing period. A hard 500-row cap would silently
    // under-report high-volume customers and create incorrect usage displays.
    const usageRows: Array<{
      created_at: string;
      run_status: "success" | "failed";
      trigger_type: "manual" | "scheduled" | "webhook";
      steps_attempted: number;
      steps_succeeded: number;
      duration_ms: number;
    }> = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data: page, error: usageError } = await context.supabase
        .from("workflow_usage_events")
        .select("created_at, run_status, trigger_type, steps_attempted, steps_succeeded, duration_ms")
        .eq("user_id", context.userId)
        .gte("created_at", periodStart)
        .lt("created_at", periodEnd)
        .order("created_at", { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (usageError) throw new Error("Your usage history could not be loaded.");
      usageRows.push(...(page ?? []));
      if (!page || page.length < pageSize) break;
    }
    return {
      account,
      plan: account ? getPlanSummary(account.plan_code) : null,
      usage: {
        runs: usageRows.length,
        successfulRuns: usageRows.filter((row) => row.run_status === "success").length,
        failedRuns: usageRows.filter((row) => row.run_status === "failed").length,
        attemptedSteps: usageRows.reduce((sum, row) => sum + row.steps_attempted, 0),
        successfulSteps: usageRows.reduce((sum, row) => sum + row.steps_succeeded, 0),
        periodStart,
        periodEnd,
      },
      recent: usageRows.slice(0, 12).map((row) => ({
        createdAt: row.created_at,
        status: row.run_status,
        trigger: row.trigger_type,
        steps: row.steps_attempted,
        durationMs: row.duration_ms,
      })),
    };
  });
