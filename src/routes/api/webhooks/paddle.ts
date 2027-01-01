import { createFileRoute } from "@tanstack/react-router";
import { receivePaymentWebhook } from "@/lib/payment-webhook-intake.server";

export const Route = createFileRoute("/api/webhooks/paddle")({
  server: {
    handlers: {
      POST: async ({ request }) => receivePaymentWebhook(request, "paddle"),
    },
  },
});
