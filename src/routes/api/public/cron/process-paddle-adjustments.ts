import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { processOnePaddleAdjustment } from "@/lib/payment-provider-adjustment-reconciliation.server";

/** Protected sandbox-first worker; one verified adjustment per invocation. */
export const Route = createFileRoute("/api/public/cron/process-paddle-adjustments")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          return Response.json(await processOnePaddleAdjustment(), { status: 200 });
        } catch {
          console.error("[adjustment worker] Paddle adjustment worker could not claim work.");
          return Response.json({ error: "Adjustment worker unavailable." }, { status: 503 });
        }
      },
    },
  },
});
