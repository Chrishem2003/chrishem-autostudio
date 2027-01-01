/**
 * The secret part of a flow's incoming URL. Derived rather than stored: changing
 * the trigger step's "key" setting gives a new URL and kills the old one.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export function webhookToken(automationId: string, nodeKey: string, secret = process.env["APP_USER_CONNECTION_KEY_SECRET"]): string {
  if (!secret) throw new Error("Incoming links are not set up on this deployment yet.");
  return createHmac("sha256", secret).update(`webhook:${automationId}:${nodeKey}`).digest("base64url");
}

export function isWebhookToken(given: string, automationId: string, nodeKey: string, secret?: string): boolean {
  const expected = Buffer.from(webhookToken(automationId, nodeKey, secret));
  const actual = Buffer.from(given);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
