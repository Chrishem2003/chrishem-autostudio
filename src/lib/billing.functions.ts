import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { AUTOMATION_PLANS, type AutomationPlanCode, type BillingCycleStatus } from "@/lib/automation-billing";
import { resolvePaddlePortalUrl } from "@/lib/paddle-portal";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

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
    successRatePercent: number;
    averageDurationMs: number;
    creditsConsumed: number;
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
    const creditDb = context.supabase as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          eq: (column: string, value: string) => {
            eq: (column: string, value: string) => {
              gte: (column: string, value: string) => {
                lt: (column: string, value: string) => Promise<{
                  data: Array<{ credits_delta: number }> | null;
                  error: { message: string } | null;
                }>;
              };
            };
          };
        };
      };
    };
    const { data: creditRows, error: creditError } = await creditDb
      .from("automation_credit_ledger")
      .select("credits_delta")
      .eq("user_id", context.userId)
      .eq("event_type", "settle")
      .gte("created_at", periodStart)
      .lt("created_at", periodEnd);
    if (creditError) throw new Error("Your credit usage could not be loaded.");
    const creditsConsumed = (creditRows ?? []).reduce(
      (sum, row) => sum + Math.max(0, -Number(row.credits_delta)),
      0,
    );
    return {
      account,
      plan: account ? getPlanSummary(account.plan_code) : null,
      usage: {
        runs: usageRows.length,
        successfulRuns: usageRows.filter((row) => row.run_status === "success").length,
        failedRuns: usageRows.filter((row) => row.run_status === "failed").length,
        attemptedSteps: usageRows.reduce((sum, row) => sum + row.steps_attempted, 0),
        successfulSteps: usageRows.reduce((sum, row) => sum + row.steps_succeeded, 0),
        successRatePercent: usageRows.length
          ? Math.round((usageRows.filter((row) => row.run_status === "success").length / usageRows.length) * 1000) / 10
          : 0,
        averageDurationMs: usageRows.length
          ? Math.round(usageRows.reduce((sum, row) => sum + row.duration_ms, 0) / usageRows.length)
          : 0,
        creditsConsumed,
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


/**
 * Creates a short-lived, authenticated Paddle customer portal session.
 * The provider customer mapping is read from the signed-in user's own
 * subscription mirror; no customer-supplied provider IDs are accepted.
 *
 * This rollout is intentionally sandbox-only until a separately approved
 * production billing launch.
 */
export const createPaddleCustomerPortalSession = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ url: string }> => {
    type SubscriptionQuery = {
      eq: (column: string, value: string) => SubscriptionQuery;
      order: (column: string, options: { ascending: boolean }) => SubscriptionQuery;
      limit: (count: number) => SubscriptionQuery;
      maybeSingle: () => Promise<{
        data: { provider_customer_id: string | null; provider_subscription_id: string } | null;
        error: { message: string } | null;
      }>;
    };
    const db = supabaseAdmin as unknown as {
      from: (table: string) => { select: (columns: string) => SubscriptionQuery };
    };
    const { data: subscription, error } = await db
      .from("automation_provider_subscriptions")
      .select("provider_customer_id, provider_subscription_id")
      .eq("user_id", context.userId)
      .eq("provider", "paddle")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error("Your billing profile could not be loaded.");
    if (!subscription?.provider_customer_id) {
      throw new Error("No verified Paddle customer profile is linked to this account yet.");
    }

    const apiKey = process.env["PADDLE_API_KEY"];
    if (!apiKey || !apiKey.startsWith("pdl_sdbx_apikey_")) {
      throw new Error("Paddle customer self-service is not enabled in the staging environment.");
    }

    const response = await fetch(
      `https://sandbox-api.paddle.com/customers/${encodeURIComponent(subscription.provider_customer_id)}/portal-sessions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ subscription_ids: [subscription.provider_subscription_id] }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      throw new Error(response.status >= 500 || response.status === 429
        ? "Paddle is temporarily unavailable. Please try again."
        : "Paddle could not create a customer portal session.");
    }

    const payload: unknown = await response.json();
    return { url: resolvePaddlePortalUrl(payload) };
  });
