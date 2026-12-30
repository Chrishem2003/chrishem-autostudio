/**
 * Resolve the canonical public origin used in OAuth callbacks.
 *
 * Never derive a credential-bearing OAuth redirect from Host or
 * X-Forwarded-Host request headers. APP_BASE_URL is deployment-controlled.
 */
export function getTrustedAppOrigin(configuredBaseUrl: string | undefined): string {
  if (!configuredBaseUrl) {
    throw new Error("APP_BASE_URL must be configured before Gmail OAuth can start.");
  }

  let url: URL;
  try {
    url = new URL(configuredBaseUrl);
  } catch {
    throw new Error("APP_BASE_URL must be a valid absolute URL.");
  }

  const isSecure = url.protocol === "https:";
  const isLocalDevelopment =
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");

  if (
    (!isSecure && !isLocalDevelopment) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error("APP_BASE_URL must be a trusted HTTPS origin (HTTP is allowed only for localhost development).");
  }

  return url.origin;
}
