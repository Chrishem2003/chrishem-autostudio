import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { classifyExecutionOutcome } from "@/lib/execution-outcome";
import { sanitizeExecutionError } from "@/lib/execution-error-sanitizer";
import { sanitizeRunOutput } from "@/lib/run-output-sanitizer";
import { executeFlowSteps } from "@/lib/execute-flow-steps.server";
import { consumeContinuation, findContinuation } from "@/lib/execution-approval-continuation.server";
import { persistExecutionApprovalPause } from "@/lib/execution-approval-request.server";
import { createSupabaseExecutionJobDependencies } from "@/lib/execution-job-queue.server";
import { processOneExecutionJob } from "@/lib/execution-job-worker";
import { buildRunFinalization } from "@/lib/run-finalization";
import { preparePersistedExecutionPlan } from "@/lib/prepare-execution-plan";
import { getLiveExecutionGovernanceBlocker } from "@/lib/workflow-governance";
import { isApprovalResumeEnabled, isDurableQueueEnabled } from "@/lib/runtime-feature-gates";
import { executeStep, livePreflightError } from "@/lib/execute-step.server";
import { executeStepWithDurableReceipt } from "@/lib/execution-action-receipts.server";
import { recordWorkflowUsage } from "@/lib/workflow-usage.server";
import { estimateWorkflowCredits, reserveWorkflowCredits, settleWorkflowCredits } from "@/lib/execution-credit-metering.server";
import type { Workflow } from "@/lib/workflow";

const MAX_JOB_RUNTIME_MS = 4 * 60 * 1000;

/**
 * Protected queue consumer. Configure the scheduler to call this endpoint
 * separately from run-scheduled; it claims and processes at most one durable job.
 * The database lease token fences heartbeats/finalization. Uncertain side effects
 * are never automatically replayed by this endpoint.
 */
export const Route = createFileRoute("/api/public/cron/run-execution-job")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        if (!isDurableQueueEnabled()) {
          return Response.json(
            { error: "Durable execution queue is disabled by rollout policy." },
            { status: 503 },
          );
        }

        const dependencies = createSupabaseExecutionJobDependencies(async (job, context) => {
          const { data: automation, error: automationError } = await supabaseAdmin
            .from("automations")
            .select("id, user_id, name, flow_json, status, workspace_id")
            .eq("id", job.automationId)
            .maybeSingle();

          if (automationError) {
            throw new Error("Could not load the automation for the queued job.");
          }
          if (!automation || automation.status !== "live") {
            return {
              status: "failed" as const,
              sideEffectCertainty: "not_attempted" as const,
              error: "Automation no longer exists or is not live; no steps were executed.",
              retryable: false,
            };
          }

          const prepared = preparePersistedExecutionPlan(automation.flow_json);
          if (!prepared.success) {
            return {
              status: "failed" as const,
              sideEffectCertainty: "not_attempted" as const,
              error: "Saved workflow failed validation; no steps were executed.",
              retryable: false,
            };
          }
          const workflow = prepared.workflow as unknown as Workflow;
          const plan = prepared.plan;

          // Enforce the same scoped approval policy at the live execution trust
          // boundary, before creating a run or invoking any provider. Draft-time
          // recommendations alone must never authorize external side effects.
          const governanceBlocker = getLiveExecutionGovernanceBlocker({
            steps: plan.nodes.map((node) => ({
              defId: node.defId,
              name: node.name,
              config: node.config as Record<string, string>,
            })),
          }, { approvalResume: isApprovalResumeEnabled() });
          if (governanceBlocker) {
            return {
              status: "failed" as const,
              sideEffectCertainty: "not_attempted" as const,
              error: governanceBlocker,
              retryable: false,
            };
          }
          // Hash the exact server-loaded, validated node plan. The digest is persisted
          // with every checkpoint so a later continuation cannot use a changed flow.
          const workflowDigest = createHash("sha256")
            .update(JSON.stringify(plan.nodes))
            .digest("hex");

          // Re-run live capability checks in the worker. The workflow or its
          // credentials may have changed after enqueue, so producer-side preflight
          // alone is not a sufficient authorization/safety boundary.
          const continuation = await findContinuation(job.id);
          if (continuation.kind === "spent") {
            return {
              status: "failed" as const,
              sideEffectCertainty: "uncertain" as const,
              error: "An earlier attempt already continued past the approval. Check what it did before running this again.",
              retryable: false,
            };
          }
          if (continuation.kind === "ready" && continuation.workflowDigest !== workflowDigest) {
            return {
              status: "failed" as const,
              sideEffectCertainty: "not_attempted" as const,
              error: "The flow was changed after it was approved. Nothing further was run; start it again.",
              retryable: false,
            };
          }
          const remainingNodes = continuation.kind === "ready" ? plan.nodes.slice(continuation.nextStepIndex) : plan.nodes;

          for (const node of remainingNodes) {
            // Approval steps never execute: the run pauses in front of them.
            if (node.defId === "logic.approval" && isApprovalResumeEnabled()) continue;
            const preflightError = await livePreflightError(node, automation.user_id);
            if (preflightError) {
              return {
                status: "failed" as const,
                sideEffectCertainty: "not_attempted" as const,
                error: preflightError,
                retryable: false,
              };
            }
          }

          // Serialize queue jobs per automation with the same lease used by
          // manual and scheduled entry points. A busy automation is safe to retry.
          const { data: executionLock, error: executionLockError } = await supabaseAdmin.rpc("claim_manual_automation", {
            _automation_id: automation.id,
            _lease_seconds: 300,
          });
          if (executionLockError) {
            throw new Error("Could not safely claim automation execution lease.");
          }
          if (!executionLock) {
            return {
              status: "failed" as const,
              sideEffectCertainty: "not_attempted" as const,
              retryAt: new Date(Date.now() + 30_000).toISOString(),
              error: "Another run currently owns this automation; this queued job did not execute any steps.",
              retryable: true,
            };
          }

          let activeRunId: string | null = null;
          let runStartedMs = Date.now();
          let entitlementClaimed = false;
          try {
          const { data: entitlementAllowed, error: entitlementError } = await supabaseAdmin.rpc(
            "claim_automation_execution_entitlement",
            { p_user_id: automation.user_id, p_automation_id: automation.id, p_job_id: job.id },
          );
          if (entitlementError) {
            return {
              status: "failed" as const,
              sideEffectCertainty: "not_attempted" as const,
              error: "Execution entitlement could not be verified; no workflow actions were started.",
              retryable: true,
            };
          }
          if (entitlementAllowed !== true) {
            return {
              status: "failed" as const,
              sideEffectCertainty: "not_attempted" as const,
              error: "This account has reached its plan execution limit or needs an active subscription.",
              retryable: false,
            };
          }
          entitlementClaimed = true;

          const heartbeat = async (): Promise<boolean> => {
            const leaseAlive = await context.heartbeat();
            if (!leaseAlive) return false;
            const { data, error } = await supabaseAdmin.rpc(
              "heartbeat_automation_execution_entitlement",
              { p_user_id: automation.user_id, p_job_id: job.id },
            );
            return !error && data === true;
          };

          const started = Date.now();
          runStartedMs = started;
          const startedAt = new Date(started).toISOString();
          const triggerType = job.triggerType === "scheduled" ? "schedule" : job.triggerType;

          const { data: run, error: runError } = await supabaseAdmin
            .from("run_logs")
            .insert({
              automation_id: automation.id,
              execution_job_id: job.id,
              workspace_id: automation.workspace_id,
              trigger_type: triggerType,
              is_dry_run: false,
              status: "running",
              started_at: startedAt,
            })
            .select("id")
            .single();

          if (runError || !run) {
            throw new Error("Could not persist the queued run before execution; no workflow steps were started.");
          }
          activeRunId = run.id;

          // Reserve the maximum billable external actions before the first side effect.
          // The reservation key is the durable queue job ID, so worker retries cannot double-reserve.
          const creditReservation = await reserveWorkflowCredits({
            userId: automation.user_id,
            executionJobId: job.id,
            estimatedCredits: estimateWorkflowCredits(remainingNodes),
            executionRunId: run.id,
          });

          // Used only after credits are held, so a refused reservation leaves the approval unused.
          const resume = continuation.kind === "ready"
            ? await consumeContinuation({ approvalId: continuation.approvalId, jobId: job.id, workerToken: job.workerToken, runId: run.id })
            : undefined;

          const execution = await executeFlowSteps({
            ...(resume ? { resume } : {}),
            nodes: plan.nodes,
            flowName: workflow.name || automation.name,
            userId: automation.user_id,
            mode: "live",
            startedAtMs: started,
            maxRuntimeMs: MAX_JOB_RUNTIME_MS,
            pauseBeforeExecute: async ({ node, index, priorOutputs }) => {
              if (node.defId !== "logic.approval") return false;
              await persistExecutionApprovalPause({
                automationId: automation.id,
                executionJobId: job.id,
                runId: run.id,
                requesterId: automation.user_id,
                workspaceId: automation.workspace_id,
                workflowDigest,
                node,
                stepIndex: index,
                priorOutputs,
                ...(plan.nodes[index + 1] ? { nextNode: plan.nodes[index + 1] } : {}),
              });
              return true;
            },
            execute: async (args) => {
              const alive = await heartbeat();
              if (!alive) {
                throw new Error("Execution lease was lost; stop before starting another external action.");
              }
              const stepIndex = plan.nodes.findIndex((candidate) => candidate.id === args.node.id);
              if (stepIndex < 0) {
                throw new Error("The executing node is not part of the validated workflow plan.");
              }
              return executeStepWithDurableReceipt({
                identity: {
                  jobId: job.id,
                  workerToken: job.workerToken,
                  runId: run.id,
                  workflowDigest,
                  stepIndex,
                },
                node: args.node,
                flowName: args.flowName,
                userId: args.userId,
                mode: args.mode,
                ...(args.values ? { values: args.values } : {}),
                execute: executeStep,
              });
            },
            persistIntent: async (node, index) => {
              const alive = await heartbeat();
              if (!alive) return null;
              const { data: intent, error } = await supabaseAdmin
                .from("run_step_logs")
                .insert({
                  run_id: run.id,
                  workspace_id: automation.workspace_id,
                  step_index: index,
                  node_id: node.id,
                  node_label: node.name.slice(0, 160),
                  status: "running",
                  outcome_state: "uncertain",
                  output_snapshot: { recoveryHint: "Queued worker recorded intent; outcome is not yet confirmed." },
                })
                .select("id")
                .single();
              if (error || !intent) return null;
              return { id: intent.id };
            },
            persistOutcome: async (intentId, step, outcomeState, checkpoint) => {
              const outputSnapshot = (sanitizeRunOutput({
                detail: step.detail,
                outcomeState,
                ...(step.outputs ? { outputs: step.outputs } : {}),
              }) ?? null) as never;

              // Successful steps advance the durable cursor and finalize their audit
              // row in one lease-fenced database transaction. Failed steps retain the
              // existing audit path and never advance the checkpoint.
              if (step.status === "success" && checkpoint) {
                const { data, error } = await supabaseAdmin.rpc(
                  "persist_execution_step_checkpoint",
                  {
                    _job_id: job.id,
                    _worker_token: job.workerToken,
                    _run_id: run.id,
                    _step_log_id: intentId,
                    _step_index: checkpoint.index,
                    _node_id: checkpoint.node.id,
                    _workflow_digest: workflowDigest,
                    _prior_outputs: checkpoint.priorOutputs as never,
                    _step_output_snapshot: outputSnapshot,
                    _duration_ms: Math.max(0, Math.round(step.ms)),
                  },
                );
                return !error && data === true;
              }

              const { error } = await supabaseAdmin
                .from("run_step_logs")
                .update({
                  status: step.status,
                  outcome_state: outcomeState,
                  duration_ms: Math.max(0, Math.round(step.ms)),
                  error_detail: step.status === "failed"
                    ? sanitizeExecutionError(step.detail, "Step failed; inspect the run summary and verify external effects before retrying.")
                    : null,
                  output_snapshot: outputSnapshot,
                })
                .eq("id", intentId)
                .eq("run_id", run.id);
              return !error;
            },
            onUnexpectedError: (node, error) => {
              console.error("[AutoStudio queue worker] Step execution failed.", {
                jobId: job.id,
                runId: run.id,
                nodeId: node.id,
                errorName: error instanceof Error ? error.name : "UnknownError",
              });
            },
            onPersistenceError: (stage, node) => {
              console.error("[AutoStudio queue worker] Audit persistence failed; flow halted.", {
                jobId: job.id,
                runId: run.id,
                nodeId: node.id,
                stage,
              });
            },
          });

          // Settle from measured successful external actions, never from planned or failed steps.
          // If settlement fails, keep the reservation for reconciliation rather than refunding
          // credits while the run's external effects may already have happened.
          if (creditReservation) {
            await settleWorkflowCredits({
              userId: automation.user_id,
              reservation: creditReservation,
              runId: run.id,
              steps: execution.steps,
              nodes: plan.nodes,
            });
          }

          const completedFinalization = buildRunFinalization({
            steps: execution.steps,
            mode: "live",
            startedAtMs: started,
          });
          // A deliberate approval pause is a terminal run attempt, not a
          // successful workflow. Keep the approval-node intent running so the
          // database authorization/continuation guards can verify its identity.
          const finalization = execution.paused
            ? {
                ...completedFinalization,
                status: "failed" as const,
                errorSummary: "Execution paused at a persisted human approval checkpoint; no gated or downstream action was attempted.",
              }
            : completedFinalization;
          const { error: finishRunError } = await supabaseAdmin
            .from("run_logs")
            .update({
              status: finalization.status,
              finished_at: finalization.finishedAt,
              duration_ms: finalization.durationMs,
              error_summary: finalization.errorSummary,
            })
            .eq("id", run.id)
            .eq("status", "running");

          if (finishRunError) {
            // Do not return success to the queue when the audit summary is unknown.
            throw new Error("Run summary could not be persisted; inspect step audit records before retrying.");
          }

          await recordWorkflowUsage({
            runId: run.id,
            executionJobId: job.id,
            automationId: automation.id,
            userId: automation.user_id,
            triggerType: job.triggerType,
            status: finalization.status === "failed" ? "failed" : "success",
            steps: execution.steps,
            durationMs: finalization.durationMs,
          });

          if (execution.paused) {
            return {
              status: "paused" as const,
              sideEffectCertainty: execution.steps.some((step) => step.status === "success")
                ? "effect_confirmed" as const
                : "confirmed_no_effect" as const,
              error: finalization.errorSummary,
            };
          }

          if (finalization.status === "failed") {
            const outcomes = execution.steps.map((step) => classifyExecutionOutcome(step.status, step.detail));
            const sideEffectCertainty = outcomes.includes("uncertain")
              ? "uncertain" as const
              : outcomes.includes("confirmed")
                ? "effect_confirmed" as const
                : "confirmed_no_effect" as const;
            return {
              status: "failed" as const,
              sideEffectCertainty,
              error: finalization.errorSummary ?? "Workflow execution failed.",
              // The approval is used up, so a fresh attempt could not continue from it.
              ...(continuation.kind === "ready" ? { retryable: false } : {}),
            };
          }

          return { status: "succeeded" as const, sideEffectCertainty: "effect_confirmed" as const };
          } catch (executionError) {
            // Keep run history reconcilable when an unexpected error occurs after
            // the run row exists. In-flight step intents stay explicitly uncertain.
            if (activeRunId) {
              const finishedAt = new Date().toISOString();
              const { error: stepRecoveryError } = await supabaseAdmin
                .from("run_step_logs")
                .update({
                  status: "failed",
                  outcome_state: "uncertain",
                  error_detail: "Worker stopped before confirming this step. Verify external effects before retrying.",
                  output_snapshot: { recoveryHint: "Queued worker failed after recording intent; verify the external outcome before retrying." },
                })
                .eq("run_id", activeRunId)
                .eq("status", "running");
              const { error: runRecoveryError } = await supabaseAdmin
                .from("run_logs")
                .update({
                  status: "failed",
                  finished_at: finishedAt,
                  duration_ms: Math.max(0, Date.now() - runStartedMs),
                  error_summary: "Queued execution stopped unexpectedly. Verify uncertain step outcomes before retrying.",
                })
                .eq("id", activeRunId)
                .eq("status", "running");
              if (stepRecoveryError || runRecoveryError) {
                console.error("[AutoStudio queue worker] Interrupted run recovery was incomplete.", {
                  jobId: job.id,
                  runId: activeRunId,
                  stepRecoveryFailed: Boolean(stepRecoveryError),
                  runRecoveryFailed: Boolean(runRecoveryError),
                });
              }
            }
            throw executionError;
          } finally {
            if (entitlementClaimed) {
              const { error: entitlementFinishError } = await supabaseAdmin.rpc(
                "finish_automation_execution_entitlement",
                { p_user_id: automation.user_id, p_job_id: job.id },
              );
              if (entitlementFinishError) {
                console.error("[AutoStudio queue worker] Execution entitlement finalization failed.", {
                  jobId: job.id,
                  automationId: automation.id,
                  errorCode: entitlementFinishError.code,
                });
              }
            }
            const { error: releaseError } = await supabaseAdmin.rpc("release_manual_automation", {
              _automation_id: automation.id,
              _lock_token: executionLock,
            });
            if (releaseError) {
              console.error("[AutoStudio queue worker] Automation lease release failed.", {
                jobId: job.id,
                automationId: automation.id,
                errorCode: releaseError.code,
              });
            }
          }
        });

        try {
          const result = await processOneExecutionJob(dependencies);
          return Response.json(result, { status: 200 });
        } catch (error) {
          console.error("[AutoStudio queue worker] Could not process a queue job.", {
            errorName: error instanceof Error ? error.name : "UnknownError",
          });
          return new Response("Queue worker failed safely", { status: 500 });
        }
      },
    },
  },
});
