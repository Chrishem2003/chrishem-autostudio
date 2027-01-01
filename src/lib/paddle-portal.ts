function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/**
 * Extract a Paddle-hosted portal URL from an API response.
 * Never redirect a customer to an arbitrary URL returned by an unexpected payload.
 */
export function resolvePaddlePortalUrl(payload: unknown): string {
  const data = record(record(payload)["data"]);
  const urls = record(data["urls"]);
  const general = record(urls["general"]);
  const candidate = general["overview"];
  if (typeof candidate !== "string") {
    throw new Error("paddle_portal_url_missing");
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("paddle_portal_url_invalid");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password
      || !(parsed.hostname === "paddle.com" || parsed.hostname.endsWith(".paddle.com"))) {
    throw new Error("paddle_portal_url_untrusted");
  }
  return parsed.toString();
}
