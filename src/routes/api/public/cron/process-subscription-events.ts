import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { processOneSubscriptionLifecycleEvent } from "@/lib/payment-provider-subscription-reconciliation.server";

/** Protected staging billing worker. One Paddle lifecycle event per invocation. */
export const Route = createFileRoute("/api/public/cron/process-subscription-events")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          return Response.json(await processOneSubscriptionLifecycleEvent(), { status: 200 });
        } catch {
          console.error("[subscription worker] Lifecycle worker could not claim work.");
          return Response.json({ error: "Subscription worker unavailable." }, { status: 503 });
        }
      },
    },
  },
});
