import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertDirectProviderExecutionDisabled } from "@/lib/direct-execution-policy";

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
    const { getConnectionForUser, saveConnectionKeyForUser } = await import("./app-user-connections.server");
    const { completeGoogleOAuth } = await import("./google-gmail.server");
    const existing = await getConnectionForUser(context.userId, CONNECTOR);
    const { refreshToken, email } = await completeGoogleOAuth({
      code: data.code,
      state: data.state,
      userId: context.userId,
      redirectUri: gmailRedirectUri(getRequest()),
      existingRefreshToken: existing?.key,
    });
    await saveConnectionKeyForUser(context.userId, CONNECTOR, refreshToken, email);
    return { ok: true, email };
  });

export const getGmailStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getConnectionForUser } = await import("./app-user-connections.server");
    const connection = await getConnectionForUser(context.userId, CONNECTOR);
    return { connected: !!connection, email: connection?.email ?? null };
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
