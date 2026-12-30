import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertDirectProviderExecutionDisabled } from "@/lib/direct-execution-policy";
import { buildGmailMessage, toRawEmail } from "./gmail-steps";

const CONNECTOR = "google_mail";

export const startGmailConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { authorizationUrl } = await import("@/integrations/google/gmail.server");
    return { authorizationUrl: authorizationUrl(context.userId) };
  });

export const completeGmailConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ code: z.string().min(1).max(4000), state: z.string().min(1).max(500) }).parse(d))
  .handler(async ({ data, context }) => {
    const google = await import("@/integrations/google/gmail.server");
    const { saveConnectionKeyForUser } = await import("./app-user-connections.server");
    if (!google.verifyState(data.state, context.userId)) throw new Error("This Gmail connection request expired. Start again.");
    const { refreshToken, accessToken } = await google.exchangeCode(data.code);
    const email = await google.lookupEmail(accessToken).catch(() => null);
    await saveConnectionKeyForUser(context.userId, CONNECTOR, refreshToken, email);
    return { ok: true, email };
  });

export const getGmailStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getConnectionForUser } = await import("./app-user-connections.server");
    const conn = await getConnectionForUser(context.userId, CONNECTOR);
    return { connected: !!conn, email: conn?.email ?? null };
  });

/** Emails the connected address itself; success unlocks live Gmail steps. */
export const sendGmailTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getConnectionForUser, markConnectionVerified } = await import("./app-user-connections.server");
    const { sendRawEmail } = await import("@/integrations/google/gmail.server");
    const conn = await getConnectionForUser(context.userId, CONNECTOR);
    if (!conn?.email) throw new Error("Connect Gmail first.");
    const { data: allowed, error } = await context.supabase.rpc("consume_gmail_test_quota" as never);
    if (error || !allowed) throw new Error("Test email limit reached (3 per hour). Try again later.");
    const message = buildGmailMessage({ to: conn.email, subject: "AutoStudio test email", body: "Your Gmail connection works." }, "Test");
    if (!message || "error" in message) throw new Error("Could not build the test email.");
    const response = await sendRawEmail(conn.key, toRawEmail(message));
    if (response === "reconnect" || !response.ok) throw new Error("Gmail did not accept the test email. Reconnect Gmail and try again.");
    await markConnectionVerified(context.userId, CONNECTOR);
    return { ok: true, email: conn.email };
  });

export const disconnectGmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { revoke } = await import("@/integrations/google/gmail.server");
    const { getConnectionForUser, deleteConnectionForUser } = await import("./app-user-connections.server");
    const conn = await getConnectionForUser(context.userId, CONNECTOR);
    if (conn) {
      await revoke(conn.key).catch(() => {});
      await deleteConnectionForUser(context.userId, CONNECTOR);
    }
    return { ok: true };
  });

export const sendGmailStep = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ config: z.record(z.string(), z.string()), flowName: z.string().max(200) }).parse(d),
  )
  .handler(async () => {
    // Retain a clear server-side guard for any stale clients calling this legacy endpoint.
    assertDirectProviderExecutionDisabled();
  });
