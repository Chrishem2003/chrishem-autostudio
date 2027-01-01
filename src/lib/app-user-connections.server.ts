import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const CONNECTION_KEY_BYTES = 32;
const CONNECTION_IV_BYTES = 12;
const CONNECTION_TAG_BYTES = 16;
const MAX_CONNECTION_CIPHERTEXT_BYTES = 16 * 1024;

function key(): Buffer {
  const raw = process.env["APP_USER_CONNECTION_KEY_SECRET"]?.trim();
  if (!raw) throw new Error("APP_USER_CONNECTION_KEY_SECRET is not set");
  // Buffer.from(base64) is permissive and can silently ignore malformed input.
  // Require canonical base64 and an exact AES-256 key length before crypto use.
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)) {
    throw new Error("APP_USER_CONNECTION_KEY_SECRET must be valid base64.");
  }
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length !== CONNECTION_KEY_BYTES || decoded.toString("base64") !== raw) {
    throw new Error("APP_USER_CONNECTION_KEY_SECRET must decode to exactly 32 bytes.");
  }
  return decoded;
}

export function encryptConnectionKey(plaintext: string): string {
  if (typeof plaintext !== "string" || !plaintext.trim()) {
    throw new Error("A non-empty connection credential is required.");
  }
  if (Buffer.byteLength(plaintext, "utf8") > MAX_CONNECTION_CIPHERTEXT_BYTES - CONNECTION_IV_BYTES - CONNECTION_TAG_BYTES) {
    throw new Error("Connection credential exceeds the supported size.");
  }
  const iv = randomBytes(CONNECTION_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}

export function decryptConnectionKey(stored: string): string {
  if (typeof stored !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(stored)) {
    throw new Error("Stored connection credential has an invalid encoding.");
  }
  const buf = Buffer.from(stored, "base64");
  if (
    buf.toString("base64") !== stored ||
    buf.length <= CONNECTION_IV_BYTES + CONNECTION_TAG_BYTES ||
    buf.length > MAX_CONNECTION_CIPHERTEXT_BYTES
  ) {
    throw new Error("Stored connection credential has an invalid size.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, CONNECTION_IV_BYTES));
  decipher.setAuthTag(buf.subarray(CONNECTION_IV_BYTES, CONNECTION_IV_BYTES + CONNECTION_TAG_BYTES));
  return Buffer.concat([
    decipher.update(buf.subarray(CONNECTION_IV_BYTES + CONNECTION_TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}

export async function saveConnectionKeyForUser(userId: string, connectorId: string, connectionAPIKey: string, accountEmail?: string | null) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("app_user_connections").upsert(
    {
      user_id: userId,
      connector_id: connectorId,
      connection_key_ciphertext: encryptConnectionKey(connectionAPIKey),
      account_email: accountEmail ?? null,
      verified_at: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,connector_id" },
  );
  if (error) throw error;
}

export async function getConnectionForUser(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("app_user_connections")
    .select("connection_key_ciphertext, account_email, verified_at")
    .eq("user_id", userId)
    .eq("connector_id", connectorId)
    .maybeSingle();
  if (error) throw error;
  return data ? { key: decryptConnectionKey(data.connection_key_ciphertext), email: data.account_email, verifiedAt: data.verified_at } : null;
}

export async function setAccountEmail(userId: string, connectorId: string, email: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("app_user_connections").update({ account_email: email }).eq("user_id", userId).eq("connector_id", connectorId);
}

export async function deleteConnectionForUser(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("app_user_connections").delete().eq("user_id", userId).eq("connector_id", connectorId);
  if (error) throw error;
}


export async function markConnectionVerified(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("app_user_connections")
    .update({ verified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("connector_id", connectorId);
  if (error) throw error;
}

export async function markConnectionUnverified(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("app_user_connections")
    .update({ verified_at: null, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("connector_id", connectorId);
  if (error) throw error;
}
