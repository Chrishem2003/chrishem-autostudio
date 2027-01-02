import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface PendingApproval {
  id: string;
  flowName: string;
  stepName: string;
  note: string | null;
  expiresAt: string;
  /** What earlier steps produced, so the decision is an informed one. */
  facts: { name: string; value: string }[];
}

export const listApprovals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PendingApproval[]> => {
    const { data, error } = await (context.supabase as unknown as SupabaseClient)
      .from("approvals")
      .select("id, node_label, note, expires_at, state, automations(name, flow_json)")
      .eq("user_id", context.userId)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error("Could not load approvals.");
    return (data ?? []).map((row) => {
      const automation = row.automations as unknown as { name?: string; flow_json?: { nodes?: { id: string; name: string }[] } } | null;
      const names = new Map((automation?.flow_json?.nodes ?? []).map((n) => [n.id, n.name]));
      const completed = (row.state as { completed?: { nodeId: string; outputs?: Record<string, unknown> }[] }).completed ?? [];
      return {
        id: row.id as string,
        flowName: automation?.name ?? "Flow",
        stepName: row.node_label as string,
        note: row.note as string | null,
        expiresAt: row.expires_at as string,
        facts: completed.flatMap((step) => Object.entries(step.outputs ?? {}).map(([field, value]) => ({
          name: `${names.get(step.nodeId) ?? "Step"} · ${field}`,
          value: String(value).slice(0, 300),
        }))).slice(0, 20),
      };
    });
  });

export const decideApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ approvalId: z.string().uuid(), approve: z.boolean() }).parse(input))
  .handler(async ({ context, data }) => {
    // Runs as the signed-in person: the database checks that the approval is theirs.
    const { data: outcome, error } = await (context.supabase as unknown as SupabaseClient)
      .rpc("decide_approval", { _approval_id: data.approvalId, _approve: data.approve });
    if (error) throw new Error(error.message);
    return { outcome: outcome as "approved" | "rejected" | "expired" };
  });
