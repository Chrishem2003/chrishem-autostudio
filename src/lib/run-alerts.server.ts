/** Emails the owner when an unattended run fails. Off unless RESEND_API_KEY and ALERT_FROM_EMAIL are set. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").slice(0, 100);

async function send(key: string, from: string, to: string, subject: string, text: string) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text }),
  });
  if (!response.ok) console.error("[alerts] email rejected", { status: response.status });
}

export async function sendApprovalAlert(userId: string, flowName: string, stepName: string) {
  const key = process.env["RESEND_API_KEY"];
  const from = process.env["ALERT_FROM_EMAIL"];
  if (!key || !from) return;
  try {
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (!data.user?.email) return;
    await send(key, from, data.user.email, `Approval needed: "${oneLine(flowName)}"`,
      `The run is paused at "${oneLine(stepName)}" and continues only if you approve it within 7 days.\n\n${process.env["APP_URL"] ?? ""}/workspace#approvals`);
  } catch {
    console.error("[alerts] email could not be sent");
  }
}

export async function sendFailureAlert(automationId: string, userId: string, flowName: string, summary: string | null) {
  const key = process.env["RESEND_API_KEY"];
  const from = process.env["ALERT_FROM_EMAIL"];
  if (!key || !from) return;
  try {
    // One email per flow per hour, however often it fails.
    const recent = await supabaseAdmin.from("run_logs").select("id", { count: "exact", head: true })
      .eq("automation_id", automationId).eq("status", "failed").eq("is_dry_run", false)
      .gte("started_at", new Date(Date.now() - 3_600_000).toISOString());
    if ((recent.count ?? 0) > 1) return;
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (!data.user?.email) return;
    await send(key, from, data.user.email, `Your flow "${oneLine(flowName)}" failed`,
      `${summary ?? "A step failed."}\n\nOpen the run history to see what happened: ${process.env["APP_URL"] ?? ""}`);
  } catch {
    // An alert must never change the outcome of the run.
    console.error("[alerts] email could not be sent");
  }
}
