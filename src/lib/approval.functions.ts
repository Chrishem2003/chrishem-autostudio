import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export interface ExecutionApproval {
  id: string;
  automationId: string;
  executionJobId: string;
  runId: string | null;
  stepIndex: number;
  status: "pending" | "approved" | "rejected" | "expired" | "cancelled";
  title: string;
  summary: string;
  requestedBy: string;
  assignedTo: string;
  expiresAt: string;
  createdAt: string;
}

/**
 * The approval tables are introduced by a staged SQL migration and are not yet
 * present in the generated client schema. Keep this narrow compatibility cast
 * local; row access remains protected by the user's Supabase JWT and RLS.
 */
function approvalTable(client: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (client as any).from("execution_approval_requests");
}

export const listExecutionApprovals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ExecutionApproval[]> => {
    const { data, error } = await approvalTable(context.supabase)
      .select("id, automation_id, execution_job_id, run_id, step_index, status, title, summary, requested_by, assigned_to, expires_at, created_at")
      .eq("assigned_to", context.userId)
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) throw new Error("Could not load the approval inbox.");
    return (data ?? []).map((row: Record<string, unknown>) => ({
      id: String(row["id"]),
      automationId: String(row["automation_id"]),
      executionJobId: String(row["execution_job_id"]),
      runId: row["run_id"] ? String(row["run_id"]) : null,
      stepIndex: Number(row["step_index"]),
      status: row["status"] as ExecutionApproval["status"],
      title: String(row["title"]),
      summary: String(row["summary"]),
      requestedBy: String(row["requested_by"]),
      assignedTo: String(row["assigned_to"]),
      expiresAt: String(row["expires_at"]),
      createdAt: String(row["created_at"]),
    }));
  });

export const decideExecutionApproval = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({
    approvalId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(2000).optional(),
  }).superRefine((value, ctx) => {
    if (value.decision === "rejected" && !value.reason) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "A rejection reason is required.", path: ["reason"] });
    }
  }).parse(input))
  .handler(async ({ context, data }) => {
    const reason = data.reason?.trim() || null;
    // RLS limits this update to the assigned reviewer; the database trigger
    // stamps the actor/time, rejects expired or already-decided requests, and
    // appends immutable decision evidence.
    const { data: updated, error } = await approvalTable(context.supabase)
      .update({ status: data.decision, decision_reason: reason })
      .eq("id", data.approvalId)
      .eq("assigned_to", context.userId)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .select("id, status")
      .maybeSingle();
    if (error) throw new Error("The approval could not be recorded. It may have expired or already been decided.");
    if (!updated) throw new Error("This approval is no longer pending or is not assigned to your account.");
    return { id: String(updated.id), status: updated.status as "approved" | "rejected" };
  });
