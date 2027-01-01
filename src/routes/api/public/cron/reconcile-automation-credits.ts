import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

/**
 * Flags aged credit reservations for operator review. It deliberately does not
 * settle or release any reservation: age is not evidence about external effects.
 */
export const Route = createFileRoute("/api/public/cron/reconcile-automation-credits")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;

        const { data, error } = await supabaseAdmin.rpc(
          "flag_stale_automation_credit_reservations",
          { p_stale_after: "1 hour" },
        );
        if (error || typeof data !== "number") {
          console.error("[AutoStudio billing] Stale credit reservation scan failed.");
          return Response.json({ error: "Credit reconciliation scan failed." }, { status: 503 });
        }

        return Response.json({
          flagged: data,
          automaticReleases: 0,
          message: "Stale reservations were queued for evidence-based review; no credits were released.",
        });
      },
    },
  },
});
