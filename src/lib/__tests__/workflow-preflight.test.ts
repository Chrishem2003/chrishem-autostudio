// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { assessWorkflowPreflight } from "../workflow-preflight";

describe("assessWorkflowPreflight", () => {
  test("keeps built-in steps separate from external connector checks", () => {
    const result = assessWorkflowPreflight({ steps: [{ defId: "logic.filter", name: "Filter", config: {} }] });
    expect(result.steps[0]?.status).toBe("internal");
    expect(result.externalSteps).toBe(0);
    expect(result.connectionChecksPerformed).toBe(false);
  });

  test("does not mistake a catalogue integration for an executable connector", () => {
    const result = assessWorkflowPreflight({ steps: [{ defId: "app.hubspot.create.contact", name: "Create HubSpot contact", config: { email: "person@example.com" } }] });
    expect(result.steps[0]?.status).toBe("catalog_only");
    expect(result.steps[0]?.label).toBe("Connector not executable");
    expect(result.readyForTest).toBe(false);
  });

  test("requires connector settings before considering runtime gates", () => {
    const result = assessWorkflowPreflight({ steps: [{ defId: "action.slack", name: "Slack message", config: {} }] });
    expect(result.steps[0]?.status).toBe("needs_configuration");
    expect(result.steps[0]?.detail).toContain("webhook");
  });

  test("reports runtime gate even when webhook settings are complete", () => {
    const result = assessWorkflowPreflight({ steps: [{ defId: "action.slack", name: "Slack message", config: { webhook: "https://hooks.slack.com/services/a/b/c", channel: "#ops", message: "Hello" } }] });
    expect(result.steps[0]?.status).toBe("runtime_blocked");
    expect(result.steps[0]?.detail).toContain("deployed outbound transport");
  });

  test("requires a user-initiated verification for configured Gmail", () => {
    const result = assessWorkflowPreflight({ steps: [{ defId: "action.gmail", name: "Send email", config: { to: "person@example.com", subject: "Hello", body: "Test" } }] });
    expect(result.steps[0]?.status).toBe("verification_required");
    expect(result.steps[0]?.detail).toContain("test send");
  });

  test("does not claim account connection checks were performed", () => {
    const result = assessWorkflowPreflight({ steps: [{ defId: "action.http", name: "HTTP request", config: { url: "https://api.example.com" } }] });
    expect(result.connectionChecksPerformed).toBe(false);
    expect(result.steps[0]?.connectionEvidence).toBe("not_checked");
  });
});
