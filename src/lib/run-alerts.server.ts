/** Emails the owner when an unattended run fails. Off unless RESEND_API_KEY and ALERT_FROM_EMAIL are set. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";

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
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: data.user.email,
        subject: `Your flow "${flowName.replace(/[\r\n]+/g, " ").slice(0, 100)}" failed`,
        text: `${summary ?? "A step failed."}\n\nOpen the run history to see what happened: ${process.env["APP_URL"] ?? ""}`,
      }),
    });
    if (!response.ok) console.error("[alerts] email rejected", { status: response.status });
  } catch {
    // An alert must never change the outcome of the run.
    console.error("[alerts] email could not be sent");
  }
}
