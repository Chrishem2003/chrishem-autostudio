import { createFileRoute } from "@tanstack/react-router";
import { fulfilTransaction, stopAutoRenew } from "@/lib/billing.server";
import { isValidWebhookSignature } from "@/lib/flutterwave.server";

export const Route = createFileRoute("/api/public/billing/flutterwave")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!isValidWebhookSignature(request.headers.get("verif-hash"))) {
          return new Response("Unauthorized", { status: 401 });
        }
        const body = (await request.json().catch(() => null)) as
          | { event?: string; data?: { id?: unknown; customer?: { email?: unknown } } }
          | null;
        if (!body) return new Response("Bad request", { status: 400 });
        try {
          if (body.event === "charge.completed" && body.data?.id != null) {
            await fulfilTransaction(String(body.data.id));
          } else if (body.event === "subscription.cancelled" && typeof body.data?.customer?.email === "string") {
            await stopAutoRenew(body.data.customer.email);
          }
        } catch (error) {
          console.error("[billing webhook] processing failed", error instanceof Error ? error.message : "unknown");
          // Non-200 asks Flutterwave to retry; recording is idempotent.
          return new Response("Retry later", { status: 500 });
        }
        return Response.json({ received: true });
      },
    },
  },
});
