// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, it } from "bun:test";
import { CONNECTOR_MANIFESTS } from "../connector-manifests";
import { assessConnectorHealth, classifyConnectorFailure } from "../connector-runtime";

const gmail = CONNECTOR_MANIFESTS.find((item) => item.id === "google_mail")!;
const chat = CONNECTOR_MANIFESTS.find((item) => item.id === "chat_webhooks")!;
const http = CONNECTOR_MANIFESTS.find((item) => item.id === "http_request")!;
const now = Date.parse("2027-01-01T12:00:00.000Z");

describe("connector runtime health", () => {
  it("does not mistake a configured webhook for an available runtime", () => {
    expect(assessConnectorHealth(chat, { connected: true }, now).status).toBe("runtime_blocked");
    expect(assessConnectorHealth(http, { connected: true }, now).canExecute).toBe(false);
  });

  it("requires server-owned Gmail connection evidence", () => {
    expect(assessConnectorHealth(gmail, null, now).status).toBe("not_connected");
    expect(assessConnectorHealth(gmail, { connected: true }, now).status).toBe("verification_required");
  });

  it("accepts only fresh Gmail verification evidence", () => {
    const fresh = new Date(now - 60_000).toISOString();
    const stale = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
    expect(assessConnectorHealth(gmail, { connected: true, verifiedAt: fresh }, now).canExecute).toBe(true);
    expect(assessConnectorHealth(gmail, { connected: true, verifiedAt: stale }, now).status).toBe("verification_required");
    expect(assessConnectorHealth(gmail, { connected: true, verifiedAt: "not-a-date" }, now).canExecute).toBe(false);
  });

  it("does not treat future-dated verification as valid", () => {
    const future = new Date(now + 60_000).toISOString();
    expect(assessConnectorHealth(gmail, { connected: true, verifiedAt: future }, now).status).toBe("verification_required");
  });
});

describe("connector provider failure classification", () => {
  it("marks preflight failures as definitely not attempted", () => {
    const result = classifyConnectorFailure({ stage: "preflight" });
    expect(result.sideEffect).toBe("not_attempted");
    expect(result.automaticRetryAllowed).toBe(false);
  });

  it("requires reconnect after authorization rejection without retrying", () => {
    const result = classifyConnectorFailure({ stage: "response_received", providerStatus: 401 });
    expect(result.classification).toBe("authentication");
    expect(result.reconnectRequired).toBe(true);
    expect(result.sideEffect).toBe("uncertain");
  });

  it("keeps rate limits and server errors out of automatic retry", () => {
    for (const providerStatus of [429, 500, 502, 503]) {
      const result = classifyConnectorFailure({ stage: "response_received", providerStatus });
      expect(result.sideEffect).toBe("uncertain");
      expect(result.automaticRetryAllowed).toBe(false);
    }
  });

  it("keeps transport timeouts uncertain and avoids exposing provider payloads", () => {
    const result = classifyConnectorFailure({ stage: "transport_unknown" });
    expect(result.classification).toBe("unknown_uncertain");
    expect(result.userMessage).not.toContain("Bearer");
  });
});
