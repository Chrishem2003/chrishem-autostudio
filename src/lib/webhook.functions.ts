import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isEventTrigger } from "@/lib/event-trigger";
import { parsePersistedWorkflow } from "@/lib/persisted-workflow";

/** The incoming URL of the caller's own saved flow. */
export const getWebhookUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ automationId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    const { data: row, error } = await context.supabase
      .from("automations").select("flow_json")
      .eq("id", data.automationId).eq("user_id", context.userId).maybeSingle();
    if (error || !row) throw new Error("Save this flow first.");
    const flow = parsePersistedWorkflow(row.flow_json);
    const trigger = flow.success ? flow.data.nodes.find((n) => isEventTrigger(n.defId)) : undefined;
    if (!trigger) throw new Error("Save this flow first.");
    const base = process.env["APP_URL"]?.replace(/\/+$/, "");
    if (!base) throw new Error("Incoming links are not set up on this deployment yet.");
    const { webhookToken } = await import("@/lib/webhook-token.server");
    return { url: `${base}/api/public/hooks/${data.automationId}/${webhookToken(data.automationId, trigger.config["key"] ?? "")}` };
  });
