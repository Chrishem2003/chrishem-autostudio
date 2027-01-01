import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isEventTrigger, triggerFields } from "@/lib/event-trigger";
import { enqueueExecutionJob } from "@/lib/execution-job-queue.server";
import { parsePersistedWorkflow } from "@/lib/persisted-workflow";
import { isDurableQueueEnabled } from "@/lib/runtime-feature-gates";
import { isWebhookToken } from "@/lib/webhook-token.server";

const MAX_BODY = 16 * 1024;
const MAX_PER_MINUTE = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reply = (status: number, message: string) => Response.json({ message }, { status });

/** Reads at most `limit` bytes, so a sender without a Content-Length cannot fill memory. */
async function readCapped(request: Request, limit: number): Promise<string | null> {
  if (!request.body) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > limit) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/** Accepts JSON or an ordinary HTML form post and queues one run. */
export const Route = createFileRoute("/api/public/hooks/$automationId/$token")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        if (!isDurableQueueEnabled()) return reply(503, "Live runs are switched off.");
        if (!UUID.test(params.automationId)) return reply(404, "Not found.");

        const { data: automation, error } = await supabaseAdmin
          .from("automations").select("status, flow_json").eq("id", params.automationId).maybeSingle();
        if (error) return reply(500, "Try again later.");
        const flow = automation ? parsePersistedWorkflow(automation.flow_json) : null;
        const trigger = flow?.success ? flow.data.nodes.find((n) => isEventTrigger(n.defId)) : undefined;
        // One answer for every wrong link, so it reveals nothing about which flows exist.
        if (!trigger || !isWebhookToken(params.token, params.automationId, trigger.config["key"] ?? "")) {
          return reply(404, "Not found.");
        }
        if (automation!.status !== "live") return reply(409, "This flow is not live.");

        if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return reply(413, "Too much data.");
        const raw = await readCapped(request, MAX_BODY);
        if (raw === null) return reply(413, "Too much data.");
        let payload: unknown = {};
        if (raw.trim()) {
          if (request.headers.get("content-type")?.includes("application/x-www-form-urlencoded")) {
            payload = Object.fromEntries(new URLSearchParams(raw));
          } else {
            try { payload = JSON.parse(raw); } catch { return reply(400, "Send JSON or a form."); }
          }
        }

        // The queue table is not in the generated Database type.
        const recent = await (supabaseAdmin as unknown as SupabaseClient)
          .from("execution_jobs").select("id", { count: "exact", head: true })
          .eq("automation_id", params.automationId).eq("trigger_type", "webhook")
          .gte("created_at", new Date(Date.now() - 60_000).toISOString());
        if (recent.error) return reply(500, "Try again later.");
        if ((recent.count ?? 0) >= MAX_PER_MINUTE) return reply(429, "Too many requests. Wait a minute.");

        // Senders that retry can pass Idempotency-Key so one event runs once.
        const given = request.headers.get("idempotency-key")?.trim().slice(0, 150);
        try {
          await enqueueExecutionJob({
            automationId: params.automationId,
            triggerType: "webhook",
            idempotencyKey: `hook:${given || crypto.randomUUID()}`,
            payload: triggerFields(payload),
          });
        } catch (enqueueError) {
          const reused = enqueueError instanceof Error && enqueueError.message.includes("reused");
          return reused ? reply(409, "That Idempotency-Key was used for different data.") : reply(500, "Try again later.");
        }
        return reply(202, "Received.");
      },
    },
  },
});
