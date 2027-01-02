/** Server side of "approved, carry on": finds and uses the one-time continuation of a job. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { SafeStepOutput } from "@/lib/runtime-data-mapping";

// The approval schema is not in the generated Supabase types yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const admin = () => supabaseAdmin as any;

export type Continuation =
  | { kind: "none" }
  /** An approval was already used by an earlier attempt: starting over would repeat work. */
  | { kind: "spent" }
  | { kind: "ready"; approvalId: string; workflowDigest: string; nextStepIndex: number };

export async function findContinuation(jobId: string): Promise<Continuation> {
  const { data, error } = await admin()
    .from("execution_approval_requests")
    .select("id, step_index, workflow_digest, resume_authorized_at, resume_consumed_at")
    .eq("execution_job_id", jobId)
    .not("resume_authorized_at", "is", null);
  if (error) throw new Error("Could not check for an approved continuation; no steps were executed.");
  const rows = (data ?? []) as Array<{ id: string; step_index: number; workflow_digest: string; resume_consumed_at: string | null }>;
  const open = rows.find((row) => !row.resume_consumed_at);
  if (open) {
    return { kind: "ready", approvalId: open.id, workflowDigest: open.workflow_digest, nextStepIndex: open.step_index + 1 };
  }
  return rows.length ? { kind: "spent" } : { kind: "none" };
}

/** Marks the approval used and returns what the steps before it produced. */
export async function consumeContinuation(input: { approvalId: string; jobId: string; workerToken: string; runId: string }) {
  const { data, error } = await admin().rpc("seed_execution_approval_continuation", {
    _approval_request_id: input.approvalId,
    _job_id: input.jobId,
    _worker_token: input.workerToken,
    _new_run_id: input.runId,
  });
  const row = data?.[0] as { next_step_index: number; prior_outputs: Record<string, SafeStepOutput> } | undefined;
  if (error || !row) throw new Error("The approved checkpoint could not be verified; no further steps were executed.");
  return { nextStepIndex: row.next_step_index, priorOutputs: row.prior_outputs };
}

/** Authorises (once) and puts the paused job back on the queue. Safe to repeat. */
export async function resumeApprovedExecution(approvalId: string, alreadyAuthorized: boolean): Promise<void> {
  if (!alreadyAuthorized) {
    const { data, error } = await admin().rpc("authorize_execution_approval_resume", { _approval_request_id: approvalId });
    if (error || data !== true) {
      throw new Error("Approval was recorded, but its continuation could not be safely authorized. The execution remains paused for reconciliation.");
    }
  }
  const { error } = await admin().rpc("requeue_approved_execution_job", { _approval_request_id: approvalId });
  if (error) throw new Error("Approval was recorded, but the run could not be queued again. Approve it again to retry.");
}
