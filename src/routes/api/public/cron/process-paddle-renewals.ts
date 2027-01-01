import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { processOnePaddleRenewal } from "@/lib/payment-provider-renewal-reconciliation.server";

/** Protected sandbox-first renewal worker. One verified Paddle renewal per invocation. */
export const Route = createFileRoute("/api/public/cron/process-paddle-renewals")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          return Response.json(await processOnePaddleRenewal(), { status: 200 });
        } catch {
          console.error("[renewal worker] Paddle renewal worker could not claim work.");
          return Response.json({ error: "Renewal worker unavailable." }, { status: 503 });
        }
      },
    },
  },
});
