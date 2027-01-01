import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertClientRunRecordIsDryRun } from "@/lib/client-run-record-policy";
import { sanitizeRunOutput } from "@/lib/run-output-sanitizer";
import { validateWorkflowActivationShape } from "@/lib/workflow-activation";

/**
 * Cloud persistence for the studio. Every save writes an immutable version row
 * so history is never overwritten and any point can be restored.
 */

const workflowSchema = z.object({
  id: z.string(),
  name: z.string(),
  vertical: z.string(),
  live: z.boolean(),
  updatedAt: z.number(),
  nodes: z.array(
    z.object({
      id: z.string(),
      defId: z.string(),
      x: z.number(),
      y: z.number(),
      name: z.string(),
      config: z.record(z.string(), z.string()),
    }),
  ),
  edges: z.array(z.object({ id: z.string(), from: z.string(), to: z.string() })),
});

export type CloudWorkflow = z.infer<typeof workflowSchema>;

async function assertWorkflowCanGoLive(flow: CloudWorkflow, userId: string): Promise<void> {
  const shapeIssues = validateWorkflowActivationShape(flow);
  if (shapeIssues.length) {
    throw new Error(`Cannot activate this workflow: ${shapeIssues.join(" ")}`);
  }
  const { livePreflightError } = await import("@/lib/execute-step.server");
  const results = await Promise.all(flow.nodes.map(async (node) => ({
    name: node.name,
    error: await livePreflightError(node, userId),
  })));
  const blocked = results.filter((item) => item.error);
  if (blocked.length) {
    const details = blocked.slice(0, 8).map((item) => `${item.name}: ${item.error}`);
    const remainder = blocked.length > details.length ? ` And ${blocked.length - details.length} more step(s) need attention.` : "";
    throw new Error(`Cannot activate this workflow. ${details.join(" ")}${remainder}`);
  }
}

export interface CloudAutomation {
  id: string;
  name: string;
  description: string | null;
  vertical: string | null;
  status: "draft" | "live" | "paused";
  version: number;
  healthScore: number;
  lastRunAt: string | null;
  updatedAt: string;
  flow: CloudWorkflow | null;
}

function toAutomation(row: {
  id: string;
  name: string;
  description: string | null;
  vertical: string | null;
  status: "draft" | "live" | "paused";
  version: number;
  health_score: number;
  last_run_at: string | null;
  updated_at: string;
  flow_json: unknown;
}): CloudAutomation {
  const parsed = workflowSchema.safeParse(row.flow_json);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    vertical: row.vertical,
    status: row.status,
    version: row.version,
    healthScore: row.health_score,
    lastRunAt: row.last_run_at,
    updatedAt: row.updated_at,
    flow: parsed.success ? parsed.data : null,
  };
}

export const listAutomations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CloudAutomation[]> => {
    const { data, error } = await context.supabase
      .from("automations")
      .select(
        "id, name, description, vertical, status, version, health_score, last_run_at, updated_at, flow_json",
      )
      .eq("user_id", context.userId)
      .order("updated_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map(toAutomation);
  });

export const saveAutomation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        automationId: z.string().uuid().optional(),
        flow: workflowSchema,
        description: z.string().max(500).optional(),
        status: z.enum(["draft", "live", "paused"]).optional(),
        changeSummary: z.string().max(300).optional(),
      })
      .parse(input),
  )
  .handler(async ({ context, data }): Promise<{ automationId: string; version: number }> => {
    const flow = data.flow as unknown as import("@/integrations/supabase/types").Json;
    let automationId = data.automationId;
    let version = 1;

    if (automationId) {
      const { data: existing, error: readErr } = await context.supabase
        .from("automations")
        .select("version, status")
        .eq("id", automationId)
        .eq("user_id", context.userId)
        .maybeSingle();
      if (readErr) throw new Error(readErr.message);
      if (!existing) throw new Error("That flow no longer exists.");
      if (data.status === "live" || (data.status === undefined && existing.status === "live")) {
        await assertWorkflowCanGoLive(data.flow, context.userId);
      }
      version = existing.version + 1;
      const { data: updated, error } = await context.supabase
        .from("automations")
        .update({
          name: data.flow.name,
          vertical: data.flow.vertical,
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.status ? { status: data.status } : {}),
          version,
          flow_json: flow,
        })
        .eq("id", automationId)
        .eq("user_id", context.userId)
        .eq("version", existing.version)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!updated) throw new Error("This workflow changed while it was being saved. Refresh and try again.");
    } else {
      if (data.status === "live") await assertWorkflowCanGoLive(data.flow, context.userId);
      const { data: created, error } = await context.supabase
        .from("automations")
        .insert({
          user_id: context.userId,
          name: data.flow.name,
          vertical: data.flow.vertical,
          ...(data.description !== undefined ? { description: data.description } : {}),
          status: data.status ?? "draft",
          version: 1,
          flow_json: flow,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      automationId = created.id;
    }

    const { error: versionErr } = await context.supabase.from("automation_versions").insert({
      automation_id: automationId,
      version_number: version,
      flow_json: flow,
      created_by: context.userId,
      change_summary: data.changeSummary ?? null,
    });
    if (versionErr) throw new Error(versionErr.message);

    return { automationId, version };
  });

export const deleteAutomation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ automationId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    const { error } = await context.supabase.from("automations").delete().eq("id", data.automationId).eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const setAutomationStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ automationId: z.string().uuid(), status: z.enum(["draft", "live", "paused"]) })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    const { data: automation, error: readError } = await context.supabase
      .from("automations")
      .select("id, version, flow_json")
      .eq("id", data.automationId)
      .eq("user_id", context.userId)
      .maybeSingle();
    if (readError) throw new Error("Could not verify automation ownership and load its saved workflow.");
    if (!automation) throw new Error("Automation not found.");
    if (data.status === "live") {
      const parsed = workflowSchema.safeParse(automation.flow_json);
      if (!parsed.success) throw new Error("This saved workflow is invalid. Reopen and save it before activation.");
      await assertWorkflowCanGoLive(parsed.data, context.userId);
    }
    const { data: updated, error } = await context.supabase
      .from("automations")
      .update({ status: data.status })
      .eq("id", data.automationId)
      .eq("user_id", context.userId)
      .eq("version", automation.version)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error("The workflow changed while activation was being checked. Refresh and try again.");
    return { ok: true };
  });

export interface CloudVersion {
  id: string;
  versionNumber: number;
  changeSummary: string | null;
  createdAt: string;
  flow: CloudWorkflow | null;
}

export const listVersions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ automationId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }): Promise<CloudVersion[]> => {
    const { data: ownedAutomation, error: ownershipError } = await context.supabase.from("automations").select("id").eq("id", data.automationId).eq("user_id", context.userId).maybeSingle();
    if (ownershipError) throw new Error("Could not verify automation ownership.");
    if (!ownedAutomation) throw new Error("Automation not found.");
    const { data: rows, error } = await context.supabase
      .from("automation_versions")
      .select("id, version_number, change_summary, created_at, flow_json")
      .eq("automation_id", data.automationId)
      .order("version_number", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r) => {
      const parsed = workflowSchema.safeParse(r.flow_json);
      return {
        id: r.id,
        versionNumber: r.version_number,
        changeSummary: r.change_summary,
        createdAt: r.created_at,
        flow: parsed.success ? parsed.data : null,
      };
    });
  });

/** Restoring writes the old flow forward as a brand-new version. */
export const restoreVersion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ automationId: z.string().uuid(), versionNumber: z.number().int().positive() }).parse(input),
  )
  .handler(async ({ context, data }) => {
    const { data: ownedAutomation, error: ownershipError } = await context.supabase.from("automations").select("id, version, status").eq("id", data.automationId).eq("user_id", context.userId).maybeSingle();
    if (ownershipError) throw new Error("Could not verify automation ownership.");
    if (!ownedAutomation) throw new Error("Automation not found.");
    const { data: snapshot, error } = await context.supabase
      .from("automation_versions")
      .select("flow_json")
      .eq("automation_id", data.automationId)
      .eq("version_number", data.versionNumber)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!snapshot) throw new Error("That saved version is gone.");
    if (ownedAutomation.status === "live") {
      const parsed = workflowSchema.safeParse(snapshot.flow_json);
      if (!parsed.success) throw new Error("That version is invalid and cannot replace a live workflow.");
      await assertWorkflowCanGoLive(parsed.data, context.userId);
    }

    const nextVersion = ownedAutomation.version + 1;
    const { data: restored, error: upErr } = await context.supabase
      .from("automations")
      .update({ flow_json: snapshot.flow_json, version: nextVersion })
      .eq("id", data.automationId)
      .eq("user_id", context.userId)
      .eq("version", ownedAutomation.version)
      .eq("status", ownedAutomation.status)
      .select("id")
      .maybeSingle();
    if (upErr) throw new Error(upErr.message);
    if (!restored) throw new Error("The workflow changed while its saved version was being restored. Refresh and try again.");

    const { error: insErr } = await context.supabase.from("automation_versions").insert({
      automation_id: data.automationId,
      version_number: nextVersion,
      flow_json: snapshot.flow_json,
      created_by: context.userId,
      change_summary: `Restored version ${data.versionNumber}`,
    });
    if (insErr) throw new Error(insErr.message);

    return { version: nextVersion };
  });

export interface CloudRun {
  id: string;
  automationId: string;
  status: string;
  triggerType: string | null;
  isDryRun: boolean;
  startedAt: string;
  durationMs: number | null;
  errorSummary: string | null;
  queueReviewRequired: boolean;
  steps: Array<{
    id: string;
    label: string | null;
    status: string;
    durationMs: number | null;
    errorDetail: string | null;
    outcomeState: string;
    output: import("@/integrations/supabase/types").Json | null;
  }>;
}

export const listRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CloudRun[]> => {
    const { data: ownedAutomations, error: ownershipError } = await context.supabase.from("automations").select("id").eq("user_id", context.userId);
    if (ownershipError) throw new Error(ownershipError.message);
    const automationIds = (ownedAutomations ?? []).map((automation) => automation.id);
    if (automationIds.length === 0) return [];
    const { data, error } = await context.supabase
      .from("run_logs")
      .select(
        "id, automation_id, status, trigger_type, is_dry_run, started_at, duration_ms, error_summary, queue_review_required, run_step_logs(id, node_label, status, duration_ms, error_detail, outcome_state, output_snapshot, step_index)",
      )
      .in("automation_id", automationIds)
      .order("started_at", { ascending: false })
      .limit(60);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      automationId: r.automation_id,
      status: r.status,
      triggerType: r.trigger_type,
      isDryRun: r.is_dry_run,
      startedAt: r.started_at,
      durationMs: r.duration_ms,
      errorSummary: r.error_summary,
      queueReviewRequired: r.queue_review_required,
      steps: [...(r.run_step_logs ?? [])]
        .sort((a, b) => a.step_index - b.step_index)
        .map((s) => ({
          id: s.id,
          label: s.node_label,
          status: s.status,
          durationMs: s.duration_ms,
          errorDetail: s.error_detail,
          outcomeState: s.outcome_state,
          output: s.output_snapshot,
        })),
    }));
  });

export const recordRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        automationId: z.string().uuid(),
        triggerType: z.string().max(80).optional(),
        isDryRun: z.boolean().default(false),
        steps: z
          .array(
            z.object({
              label: z.string().max(160),
              status: z.enum(["success", "failed", "halted", "dry_run"]),
              durationMs: z.number().int().nonnegative(),
              detail: z.string().max(500).optional(),
              output: z.record(z.string(), z.unknown()).optional(),
            }),
          )
          .max(200),
      })
      .parse(input),
  )
  .handler(async ({ context, data }) => {
    assertClientRunRecordIsDryRun(data.isDryRun);
    const { data: ownedAutomation, error: ownershipError } = await context.supabase.from("automations").select("id").eq("id", data.automationId).eq("user_id", context.userId).maybeSingle();
    if (ownershipError) throw new Error("Could not verify automation ownership.");
    if (!ownedAutomation) throw new Error("Automation not found.");
    const failed = data.steps.find((s) => s.status === "failed" || s.status === "halted");
    const duration = data.steps.reduce((sum, s) => sum + s.durationMs, 0);

    const { data: run, error } = await context.supabase
      .from("run_logs")
      .insert({
        automation_id: data.automationId,
        status: failed ? "failed" : data.isDryRun ? "dry_run" : "success",
        trigger_type: data.triggerType ?? "manual",
        is_dry_run: data.isDryRun,
        finished_at: new Date().toISOString(),
        duration_ms: duration,
        error_summary: failed ? `${failed.label}: ${failed.detail ?? "step failed"}` : null,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    if (data.steps.length) {
      const { error: stepErr } = await context.supabase.from("run_step_logs").insert(
        data.steps.map((s, i) => ({
          run_id: run.id,
          step_index: i,
          node_label: s.label,
          status: s.status,
          duration_ms: s.durationMs,
          error_detail: s.detail ?? null,
          output_snapshot: (sanitizeRunOutput(s.output) ?? null) as never,
        })),
      );
      if (stepErr) throw new Error(stepErr.message);
    }

    // Health score: recent success rate over the last 20 runs.
    const { data: recent } = await context.supabase
      .from("run_logs")
      .select("status")
      .eq("automation_id", data.automationId)
      .order("started_at", { ascending: false })
      .limit(20);
    const rows = recent ?? [];
    const ok = rows.filter((r) => r.status === "success" || r.status === "dry_run").length;
    const health = rows.length ? Math.round((ok / rows.length) * 100) : 100;

    await context.supabase
      .from("automations")
      .update({ last_run_at: new Date().toISOString(), health_score: health })
      .eq("id", data.automationId)
      .eq("user_id", context.userId);

    return { runId: run.id, health };
  });

export interface CloudIntegration {
  id: string;
  provider: string;
  accountLabel: string | null;
  authKind: string;
  status: "connected" | "needs_reauth" | "revoked" | "error";
  scopes: string[];
  lastVerifiedAt: string | null;
}

export const listIntegrations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<CloudIntegration[]> => {
    const { data, error } = await context.supabase
      .from("integrations")
      .select("id, provider, account_label, auth_kind, status, scopes, last_verified_at")
      .eq("user_id", context.userId)
      .order("provider");
    if (error) throw new Error(error.message);
    // Legacy metadata rows are not proof of an OAuth grant or working credentials.
    // Until a provider-specific server-side exchange exists, expose them as requiring re-auth.
    return (data ?? []).map((r) => ({
      id: r.id,
      provider: r.provider,
      accountLabel: r.account_label,
      authKind: r.auth_kind,
      status: "needs_reauth" as const,
      scopes: [],
      lastVerifiedAt: null,
    }));
  });

export const connectIntegration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        provider: z.string().min(1).max(80),
        accountLabel: z.string().max(160).optional(),
        authKind: z.enum(["oauth2", "apiKey", "basic", "none"]).default("oauth2"),
        scopes: z.array(z.string().max(80)).max(30).default([]),
      })
      .parse(input),
  )
  .handler(async () => {
    throw new Error("This provider does not have a completed server-side OAuth or credential verification flow yet. No connection was created.");
  });

export const verifyIntegration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ integrationId: z.string().uuid() }).parse(input))
  .handler(async () => {
    throw new Error("A user action cannot mark an integration verified. Complete the provider-specific server-side verification first.");
  });

export const disconnectIntegration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ integrationId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    const { data: integ, error: lookupError } = await context.supabase
      .from("integrations").select("provider").eq("id", data.integrationId).eq("user_id", context.userId).maybeSingle();
    if (lookupError) throw new Error("Could not verify integration ownership.");
    const { error } = await context.supabase.from("integrations").delete().eq("id", data.integrationId).eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    // Scoped revocation: pause only the live flows that use this app.
    let paused: string[] = [];
    if (integ?.provider) {
      const { NODES } = await import("./automation-catalog");
      const provider = integ.provider.toLowerCase();
      const { data: autos } = await context.supabase
        .from("automations").select("id, name, flow_json").eq("status", "live").eq("user_id", context.userId);
      const hit = (autos ?? []).filter((a) => {
        const nodes = ((a.flow_json as { nodes?: Array<{ defId: string }> } | null)?.nodes ?? []);
        return nodes.some((n) => NODES[n.defId]?.tool.toLowerCase() === provider);
      });
      if (hit.length) {
        const { error: pauseError } = await context.supabase.from("automations").update({ status: "paused" }).in("id", hit.map((a) => a.id)).eq("user_id", context.userId);
        if (pauseError) throw new Error("Integration was disconnected, but affected automations could not all be paused.");
        paused = hit.map((a) => a.name);
      }
    }
    return { ok: true, paused };
  });
