/** Gmail through your own Google OAuth client. Server-only. */
import { createHmac, timingSafeEqual } from "node:crypto";

export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const SCOPES = [GMAIL_SEND_SCOPE, "https://www.googleapis.com/auth/userinfo.email"];
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const STATE_TTL_MS = 10 * 60 * 1000;

function config() {
  const clientId = process.env["GOOGLE_CLIENT_ID"];
  const clientSecret = process.env["GOOGLE_CLIENT_SECRET"];
  const appUrl = process.env["APP_URL"];
  const stateKey = process.env["APP_USER_CONNECTION_KEY_SECRET"];
  if (!clientId || !clientSecret || !appUrl || !stateKey) throw new Error("Gmail isn't set up for this app yet.");
  return { clientId, clientSecret, stateKey, redirectUri: new URL("/oauth/gmail/return", appUrl).toString() };
}

const sign = (payload: string, key: string) => createHmac("sha256", `gmail-state:${key}`).update(payload).digest("base64url");

/** The state ties a Google callback to the signed-in user who started it. */
export function createState(userId: string, now = Date.now()): string {
  const payload = `${userId}.${now + STATE_TTL_MS}`;
  return `${payload}.${sign(payload, config().stateKey)}`;
}

export function verifyState(state: string, userId: string, now = Date.now()): boolean {
  const [owner, expires, signature, ...rest] = state.split(".");
  if (!owner || !expires || !signature || rest.length) return false;
  const expected = Buffer.from(sign(`${owner}.${expires}`, config().stateKey));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  return owner === userId && Number(expires) > now;
}

export function authorizationUrl(userId: string): string {
  const { clientId, redirectUri } = config();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state: createState(userId),
  }).toString();
  return url.toString();
}

async function tokenRequest(params: Record<string, string>) {
  const { clientId, clientSecret } = config();
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string; refresh_token?: string; scope?: string; error?: string;
  };
  return { status: response.status, ok: response.ok, body };
}

export async function exchangeCode(code: string): Promise<{ refreshToken: string; accessToken: string }> {
  const { ok, body } = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: config().redirectUri });
  if (!ok || !body.refresh_token || !body.access_token) throw new Error("Google did not complete the Gmail connection. Try again.");
  if (!body.scope?.split(" ").includes(GMAIL_SEND_SCOPE)) throw new Error("Permission to send email was not granted.");
  return { refreshToken: body.refresh_token, accessToken: body.access_token };
}

export async function lookupEmail(accessToken: string): Promise<string | null> {
  const response = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;
  return ((await response.json()) as { email?: string }).email ?? null;
}

/** Returns "reconnect" when Google no longer accepts the stored grant. */
export async function sendRawEmail(refreshToken: string, raw: string): Promise<Response | "reconnect"> {
  const token = await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
  if (token.body.error === "invalid_grant") return "reconnect";
  if (!token.body.access_token) return new Response(null, { status: token.status >= 400 ? token.status : 502 });
  return fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token.body.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(30_000),
  });
}

export async function revoke(refreshToken: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(20_000),
  });
}
