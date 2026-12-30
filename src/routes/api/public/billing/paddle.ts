import { createFileRoute } from "@tanstack/react-router";
import { applyPaddleAction } from "@/lib/billing.server";
import { readPaddleEvent } from "@/lib/paddle-event";
import { isValidPaddleSignature } from "@/lib/paddle.server";

export const Route = createFileRoute("/api/public/billing/paddle")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        if (!isValidPaddleSignature(request.headers.get("paddle-signature"), raw)) {
          return new Response("Unauthorized", { status: 401 });
        }
        try {
          await applyPaddleAction(readPaddleEvent(JSON.parse(raw)));
        } catch (error) {
          console.error("[billing webhook] processing failed", error instanceof Error ? error.message : "unknown");
          return new Response("Retry later", { status: 500 });
        }
        return Response.json({ received: true });
      },
    },
  },
});
