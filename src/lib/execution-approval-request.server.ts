import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { SafeStepOutput } from "@/lib/runtime-data-mapping";
import type { WorkflowNode } from "@/lib/workflow";

interface ApprovalPauseInput {
  automationId: string;
  executionJobId: string;
  runId: string;
  requesterId: string;
  workspaceId: string | null;
  workflowDigest: string;
  node: WorkflowNode;
  stepIndex: number;
  priorOutputs: Record<string, SafeStepOutput>;
  nextNode?: WorkflowNode;
}

/**
 * Persist an owner-reviewed approval against the exact checkpoint and the
 * already-recorded in-flight approval-node intent. The owner-only assignment
 * deliberately matches the current database authorization model.
 */
export async function persistExecutionApprovalPause(input: ApprovalPauseInput): Promise<string> {
  if (!Number.isInteger(input.stepIndex) || input.stepIndex < 1 || input.stepIndex > 100) {
    throw new Error("Approval checkpoint must follow at least one completed step.");
  }

  // The approval schema is introduced by staged migrations and is not yet in
  // generated Supabase types. Keep the compatibility cast server-local.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = supabaseAdmin as any;
  const { data: checkpoint, error: checkpointError } = await admin
    .from("execution_step_checkpoints")
    .select("checkpoint_version, next_step_index, workflow_digest")
    .eq("run_id", input.runId)
    .eq("execution_job_id", input.executionJobId)
    .maybeSingle();

  if (checkpointError || !checkpoint
    || checkpoint.next_step_index !== input.stepIndex
    || checkpoint.workflow_digest !== input.workflowDigest
    || !Number.isInteger(checkpoint.checkpoint_version)
    || checkpoint.checkpoint_version < 1) {
    throw new Error("The approval request could not be bound to the current durable checkpoint.");
  }

  const title = `Approval required: ${input.node.name}`.slice(0, 160);
  const nextAction = input.nextNode
    ? `The next workflow step is “${input.nextNode.name}” (${input.nextNode.defId}).`
    : "This is the final workflow step.";
  const summary = `Review this workflow checkpoint before it continues. ${nextAction} No action for the approval step or any later step has been attempted.`.slice(0, 2000);

  const { data: approval, error } = await admin
    .from("execution_approval_requests")
    .insert({
      automation_id: input.automationId,
      execution_job_id: input.executionJobId,
      run_id: input.runId,
      workspace_id: input.workspaceId,
      step_index: input.stepIndex,
      requested_by: input.requesterId,
      assigned_to: input.requesterId,
      status: "pending",
      title,
      summary,
      requested_action: {
        node_id: input.node.id,
        node_type: input.node.defId,
        node_name: input.node.name.slice(0, 160),
        next_node_id: input.nextNode?.id ?? null,
        next_node_type: input.nextNode?.defId ?? null,
        next_node_name: input.nextNode?.name.slice(0, 160) ?? null,
      },
      resume_cursor: {
        next_step_index: input.stepIndex,
        prior_outputs: input.priorOutputs,
      },
      workflow_digest: input.workflowDigest,
      checkpoint_version: checkpoint.checkpoint_version,
      node_id: input.node.id,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select("id")
    .single();

  if (error || !approval || typeof approval.id !== "string") {
    // The insert may have committed while its response was lost. Reconcile the
    // unique job/step identity before failing so a retry cannot create a second
    // approval or strand a valid pending request.
    const { data: existing, error: readError } = await admin
      .from("execution_approval_requests")
      .select("id, run_id, status, workflow_digest, checkpoint_version, node_id")
      .eq("execution_job_id", input.executionJobId)
      .eq("step_index", input.stepIndex)
      .maybeSingle();
    if (!readError && existing
      && existing.run_id === input.runId
      && existing.status === "pending"
      && existing.workflow_digest === input.workflowDigest
      && existing.checkpoint_version === checkpoint.checkpoint_version
      && existing.node_id === input.node.id
      && typeof existing.id === "string") {
      return existing.id;
    }
    throw new Error("The approval request could not be durably recorded or reconciled.");
  }
  return approval.id;
}
