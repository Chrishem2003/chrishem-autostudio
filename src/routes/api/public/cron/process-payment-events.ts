import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { processOnePaymentEvent } from "@/lib/payment-provider-reconciliation.server";

/** Protected staging billing worker. One event per invocation; provider calls are sandbox-only. */
export const Route = createFileRoute("/api/public/cron/process-payment-events")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          return Response.json(await processOnePaymentEvent(), { status: 200 });
        } catch {
          console.error("[billing worker] Payment event worker could not claim work.");
          return Response.json({ error: "Payment worker unavailable." }, { status: 503 });
        }
      },
    },
  },
});
