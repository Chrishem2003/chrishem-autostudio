import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const PROFILE_ENDPOINT = "https://gmail.googleapis.com/gmail/v1/users/me/profile";
const SEND_ENDPOINT = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const SCOPES = [
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/gmail.send",
];
const STATE_TTL_MS = 10 * 60 * 1000;

export class GoogleOAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reconnectRequired = false,
  ) {
    super(message);
    this.name = "GoogleOAuthError";
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}

function signState(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createGoogleOAuthState(
  userId: string,
  secret: string,
  now = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      iat: now,
      nonce: randomBytes(18).toString("base64url"),
    }),
  ).toString("base64url");
  return `${payload}.${signState(payload, secret)}`;
}

export function verifyGoogleOAuthState(
  state: string,
  userId: string,
  secret: string,
  now = Date.now(),
): boolean {
  const [payload, signature, extra] = state.split(".");
  if (!payload || !signature || extra !== undefined) return false;

  const expected = Buffer.from(signState(payload, secret));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      sub?: unknown;
      iat?: unknown;
      nonce?: unknown;
    };
    if (parsed.sub !== userId || typeof parsed.iat !== "number") return false;
    if (typeof parsed.nonce !== "string" || parsed.nonce.length < 16) return false;
    const age = now - parsed.iat;
    return age >= -60_000 && age <= STATE_TTL_MS;
  } catch {
    return false;
  }
}

export function createGoogleOAuthUrl(userId: string, redirectUri: string): string {
  const clientId = requiredEnv("GOOGLE_CLIENT_ID");
  const stateSecret = requiredEnv("GOOGLE_OAUTH_STATE_SECRET");
  const redirect = new URL(redirectUri);
  if (redirect.protocol !== "https:" && !(redirect.protocol === "http:" && redirect.hostname === "localhost")) {
    throw new Error("Google OAuth redirect URI must use HTTPS (except localhost development).");
  }

  const url = new URL(AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirect.toString());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", createGoogleOAuthState(userId, stateSecret));
  return url.toString();
}

async function exchangeAuthorizationCode(
  code: string,
  redirectUri: string,
): Promise<{ accessToken: string; refreshToken?: string }> {
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: requiredEnv("GOOGLE_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = (await response.json().catch(() => null)) as
    | { access_token?: unknown; refresh_token?: unknown }
    | null;
  if (!response.ok || typeof payload?.access_token !== "string") {
    throw new GoogleOAuthError("Google authorization could not be completed. Try connecting Gmail again.", response.status || 502, true);
  }
  return {
    accessToken: payload.access_token,
    ...(typeof payload.refresh_token === "string" ? { refreshToken: payload.refresh_token } : {}),
  };
}

async function readGoogleProfile(accessToken: string): Promise<string> {
  const response = await fetch(PROFILE_ENDPOINT, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  const payload = (await response.json().catch(() => null)) as { emailAddress?: unknown } | null;
  if (!response.ok || typeof payload?.emailAddress !== "string") {
    throw new GoogleOAuthError("Google did not return the connected account email.", response.status || 502, response.status === 401 || response.status === 403);
  }
  return payload.emailAddress;
}

export async function completeGoogleOAuth(input: {
  code: string;
  state: string;
  userId: string;
  redirectUri: string;
}): Promise<{ refreshToken: string; email: string }> {
  const secret = requiredEnv("GOOGLE_OAUTH_STATE_SECRET");
  if (!verifyGoogleOAuthState(input.state, input.userId, secret)) {
    throw new Error("Google sign-in state is invalid or expired. Start the Gmail connection again.");
  }
  const tokens = await exchangeAuthorizationCode(input.code, input.redirectUri);
  if (!tokens.refreshToken) {
    throw new Error("Google did not issue offline access. Revoke AutoStudio access in your Google Account and connect again.");
  }
  const refreshToken = `google-oauth:${tokens.refreshToken}`;
  const email = await readGoogleProfile(tokens.accessToken);
  return { refreshToken, email };
}

export async function refreshGoogleAccessToken(storedRefreshToken: string): Promise<string> {
  if (!storedRefreshToken.startsWith("google-oauth:")) {
    throw new GoogleOAuthError("Gmail must be reconnected after the provider migration.", 401, true);
  }
  const refreshToken = storedRefreshToken.slice("google-oauth:".length);
  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: requiredEnv("GOOGLE_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!response.ok || typeof payload?.access_token !== "string") {
    throw new GoogleOAuthError(
      "Gmail access needs renewing. Reconnect Gmail and verify it again.",
      response.status || 502,
      [400, 401, 403].includes(response.status),
    );
  }
  return payload.access_token;
}

export async function getGoogleGmailProfile(refreshToken: string): Promise<string> {
  const accessToken = await refreshGoogleAccessToken(refreshToken);
  return readGoogleProfile(accessToken);
}

export async function sendGoogleGmailMessage(refreshToken: string, raw: string): Promise<Response> {
  const accessToken = await refreshGoogleAccessToken(refreshToken);
  return fetch(SEND_ENDPOINT, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(30_000),
  });
}

export async function revokeGoogleRefreshToken(storedRefreshToken: string): Promise<void> {
  if (!storedRefreshToken.startsWith("google-oauth:")) return;
  const refreshToken = storedRefreshToken.slice("google-oauth:".length);
  await fetch(REVOKE_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);
}


/** Builds the exact, non-user-authored message used to verify Gmail send permission. */
export function buildGoogleGmailVerificationRaw(accountEmail: string): string {
  const recipient = accountEmail.trim();
  if (!/^[^\\s<>@]+@[^\\s<>@]+\\.[^\\s<>@]+$/.test(recipient)) {
    throw new GoogleOAuthError("The connected Gmail account did not provide a valid address.", 400, true);
  }
  const rawMessage = [
    `To: ${recipient}`,
    "Subject: AutoStudio Gmail connection test",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 7bit",
    "",
    "This is a verification email requested from your AutoStudio Accounts panel.",
    "Your Gmail send permission is working. You can delete this message.",
  ].join("\\r\\n");
  return Buffer.from(rawMessage, "utf8").toString("base64url");
}

/** Sends a clearly labelled, user-requested verification message to the
 * account's own address. Gmail's send-only permission is proven only when
 * the provider accepts this message; no inbox access is required. */
export async function sendGoogleGmailVerificationMessage(
  refreshToken: string,
  accountEmail: string,
): Promise<Response> {
  return sendGoogleGmailMessage(refreshToken, buildGoogleGmailVerificationRaw(accountEmail));
}
