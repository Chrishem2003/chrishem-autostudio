import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertDirectProviderExecutionDisabled } from "@/lib/direct-execution-policy";
import { getConnectorManifest } from "@/lib/connector-manifests";
import { assessConnectorHealth } from "@/lib/connector-runtime";

const CONNECTOR = "google_mail";

function gmailRedirectUri(request: Request): string {
  const url = new URL(request.url);
  const sandboxHost = url.hostname === "localhost" ? request.headers.get("x-forwarded-host") : null;
  return new URL("/oauth/gmail/return", sandboxHost ? `https://${sandboxHost}` : url.origin).toString();
}

export const startGmailConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { createGoogleOAuthUrl } = await import("./google-gmail.server");
    const redirectUri = gmailRedirectUri(getRequest());
    return { authorizationUrl: createGoogleOAuthUrl(context.userId, redirectUri) };
  });

export const completeGmailConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) =>
    z.object({
      code: z.string().min(1).max(4000),
      state: z.string().min(1).max(4096),
    }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { saveConnectionKeyForUser } = await import("./app-user-connections.server");
    const { completeGoogleOAuth } = await import("./google-gmail.server");
    const { refreshToken, email } = await completeGoogleOAuth({
      code: data.code,
      state: data.state,
      userId: context.userId,
      redirectUri: gmailRedirectUri(getRequest()),
    });
    await saveConnectionKeyForUser(context.userId, CONNECTOR, refreshToken, email);
    return { ok: true, email };
  });

export const getGmailStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getConnectionForUser } = await import("./app-user-connections.server");
    const connection = await getConnectionForUser(context.userId, CONNECTOR);
    const manifest = getConnectorManifest(CONNECTOR);
    const health = manifest
      ? assessConnectorHealth(manifest, connection ? { connected: true, verifiedAt: connection.verifiedAt, accountLabel: connection.email } : null)
      : null;
    return {
      connected: !!connection,
      email: connection?.email ?? null,
      verifiedAt: connection?.verifiedAt ?? null,
      health: health ? {
        status: health.status,
        canExecute: health.canExecute,
        label: health.label,
        detail: health.detail,
      } : null,
    };
  });

export const verifyGmailSendPermission = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getConnectionForUser, markConnectionUnverified, markConnectionVerified } = await import("./app-user-connections.server");
    const { sendGoogleGmailVerificationMessage, GoogleOAuthError } = await import("./google-gmail.server");
    const connection = await getConnectionForUser(context.userId, CONNECTOR);
    if (!connection?.email) throw new Error("Connect Gmail before requesting a test email.");
    try {
      const response = await sendGoogleGmailVerificationMessage(connection.key, connection.email);
      if (response.status === 401 || response.status === 403) {
        await response.arrayBuffer().catch(() => undefined);
        await markConnectionUnverified(context.userId, CONNECTOR);
        throw new Error("Google rejected the Gmail permission. Reconnect Gmail and try again.");
      }
      if (!response.ok) {
        await response.arrayBuffer().catch(() => undefined);
        throw new Error(`Google did not accept the test email (HTTP ${response.status}). Try again or reconnect Gmail.`);
      }
      await response.arrayBuffer().catch(() => undefined);
      await markConnectionVerified(context.userId, CONNECTOR);
      return { ok: true, verifiedAt: new Date().toISOString(), recipient: connection.email };
    } catch (error) {
      if (error instanceof GoogleOAuthError && error.reconnectRequired) {
        await markConnectionUnverified(context.userId, CONNECTOR);
        throw new Error("Gmail access has expired or been revoked. Reconnect Gmail.");
      }
      throw error;
    }
  });

export const disconnectGmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getConnectionForUser, deleteConnectionForUser } = await import("./app-user-connections.server");
    const { revokeGoogleRefreshToken } = await import("./google-gmail.server");
    const connection = await getConnectionForUser(context.userId, CONNECTOR);
    if (connection) {
      await revokeGoogleRefreshToken(connection.key);
      await deleteConnectionForUser(context.userId, CONNECTOR);
    }
    return { ok: true };
  });

export const sendGmailStep = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) =>
    z.object({ config: z.record(z.string(), z.string()), flowName: z.string().max(200) }).parse(data),
  )
  .handler(async () => {
    // Retain a clear server-side guard for any stale clients calling this legacy endpoint.
    assertDirectProviderExecutionDisabled();
  });
