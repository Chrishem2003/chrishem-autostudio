import type { ConnectorManifest } from "./connector-manifests";

export type ConnectorHealthStatus =
  | "runtime_blocked"
  | "not_connected"
  | "verification_required"
  | "verified"
  | "configured_unverified"
  | "not_applicable";

export interface ConnectorConnectionEvidence {
  connected: boolean;
  verifiedAt?: string | null;
  accountLabel?: string | null;
}

export interface ConnectorHealth {
  status: ConnectorHealthStatus;
  canExecute: boolean;
  label: string;
  detail: string;
  accountLabel: string | null;
  verifiedAt: string | null;
}

const GMAIL_VERIFICATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Produces truthful, non-secret connector health from server-owned evidence.
 * This function never treats a client-side label or configuration as proof.
 */
export function assessConnectorHealth(
  manifest: ConnectorManifest,
  evidence: ConnectorConnectionEvidence | null,
  now = Date.now(),
): ConnectorHealth {
  const base = {
    accountLabel: evidence?.accountLabel ?? null,
    verifiedAt: evidence?.verifiedAt ?? null,
  };

  if (manifest.runtime === "deployment-gated") {
    return {
      ...base,
      status: "runtime_blocked",
      canExecute: false,
      label: "Runtime unavailable",
      detail: "The deployed outbound transport has not passed its required runtime checks. Configuration is not execution proof.",
    };
  }

  if (manifest.authModel === "oauth") {
    if (!evidence?.connected) {
      return {
        ...base,
        status: "not_connected",
        canExecute: false,
        label: "Not connected",
        detail: "Connect this provider account before running the action.",
      };
    }

    if (manifest.verification === "user-initiated-test-send") {
      const verifiedAt = evidence.verifiedAt ? Date.parse(evidence.verifiedAt) : Number.NaN;
      const age = now - verifiedAt;
      if (!Number.isFinite(verifiedAt) || age < 0 || age >= GMAIL_VERIFICATION_MAX_AGE_MS) {
        return {
          ...base,
          status: "verification_required",
          canExecute: false,
          label: "Verification required",
          detail: "A user-requested provider test must be accepted within the last 30 days.",
        };
      }
      return {
        ...base,
        status: "verified",
        canExecute: true,
        label: "Verified for sending",
        detail: "The server has current evidence of the provider's send permission. This does not guarantee recipient delivery.",
      };
    }
  }

  return {
    ...base,
    status: "configured_unverified",
    canExecute: false,
    label: "Configured; not verified",
    detail: "Configuration alone does not prove provider authorization or delivery.",
  };
}

export type ConnectorFailureStage =
  | "preflight"
  | "before_request"
  | "response_received"
  | "transport_unknown";

export type ConnectorFailureClass =
  | "blocked_before_execution"
  | "authentication"
  | "rate_limited"
  | "provider_rejected"
  | "transient_or_uncertain"
  | "unknown_uncertain";

export interface ConnectorFailureAssessment {
  classification: ConnectorFailureClass;
  sideEffect: "not_attempted" | "uncertain";
  reconnectRequired: boolean;
  automaticRetryAllowed: false;
  userMessage: string;
}

/**
 * Conservative provider failure classification. External-message and generic
 * HTTP actions never receive automatic retries from this classifier because a
 * timeout or ambiguous response may follow an accepted side effect.
 */
export function classifyConnectorFailure(input: {
  stage: ConnectorFailureStage;
  providerStatus?: number;
}): ConnectorFailureAssessment {
  if (input.stage === "preflight" || input.stage === "before_request") {
    return {
      classification: "blocked_before_execution",
      sideEffect: "not_attempted",
      reconnectRequired: false,
      automaticRetryAllowed: false,
      userMessage: "The action was blocked before any provider request was sent. Fix the setup issue and run it again.",
    };
  }

  const status = input.providerStatus;
  if (status === 401 || status === 403) {
    return {
      classification: "authentication",
      sideEffect: "uncertain",
      reconnectRequired: true,
      automaticRetryAllowed: false,
      userMessage: "The provider rejected the current authorization. Reconnect or renew access, then review the run before retrying.",
    };
  }

  if (status === 429) {
    return {
      classification: "rate_limited",
      sideEffect: "uncertain",
      reconnectRequired: false,
      automaticRetryAllowed: false,
      userMessage: "The provider is rate limiting requests. Wait, check the run history for acceptance, and retry only when safe.",
    };
  }

  if (typeof status === "number" && status >= 400 && status < 500 && status !== 408) {
    return {
      classification: "provider_rejected",
      sideEffect: "uncertain",
      reconnectRequired: false,
      automaticRetryAllowed: false,
      userMessage: "The provider rejected the request. Review the action settings and provider response before retrying.",
    };
  }

  if (status === 408 || (typeof status === "number" && status >= 500)) {
    return {
      classification: "transient_or_uncertain",
      sideEffect: "uncertain",
      reconnectRequired: false,
      automaticRetryAllowed: false,
      userMessage: "The provider response was inconclusive. Check the destination or provider history before retrying to avoid duplicate actions.",
    };
  }

  return {
    classification: "unknown_uncertain",
    sideEffect: "uncertain",
    reconnectRequired: false,
    automaticRetryAllowed: false,
    userMessage: "The outcome could not be confirmed. Review provider history before retrying.",
  };
}
