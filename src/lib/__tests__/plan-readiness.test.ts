// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { planReadiness, type Plan } from "../intent";

describe("planReadiness", () => {
  test("reports missing setup fields rather than guessing values", () => {
    const plan: Plan = {
      intent: "Send a message when a lead arrives",
      source: "local",
      notes: [],
      steps: [
        { defId: "trigger.webhook", name: "Webhook", config: {}, reason: "start" },
        { defId: "action.slack", name: "Slack message", config: { channel: "#sales" }, reason: "notify" },
        { defId: "output.report", name: "Build report", config: { template: "Lead summary" }, reason: "report" },
      ],
    };
    const readiness = planReadiness(plan);
    expect(readiness.readySteps).toBe(1);
    expect(readiness.needsSetup).toEqual([
      { stepName: "Webhook", fields: ["Path"] },
      { stepName: "Slack message", fields: ["Slack webhook link (sends for real)", "Message"] },
    ]);
    expect(readiness.totalRequiredFields).toBe(3);
  });

  test("treats unresolved template placeholders as needing setup", () => {
    const plan: Plan = {
      intent: "Send email",
      source: "local",
      notes: [],
      steps: [{ defId: "action.email", name: "Send email", config: { to: "{{email}}" }, reason: "notify" }],
    };
    expect(planReadiness(plan).needsSetup[0]?.fields).toEqual(["To", "Subject", "Body"]);
  });

  test("marks fully configured steps ready", () => {
    const plan: Plan = {
      intent: "Post to Slack",
      source: "local",
      notes: [],
      steps: [{ defId: "action.slack", name: "Slack message", config: { webhook: "https://hooks.slack.com/services/a/b/c", channel: "#ops", message: "Hello" }, reason: "notify" }],
    };
    expect(planReadiness(plan)).toEqual({ readySteps: 1, needsSetup: [], totalRequiredFields: 0 });
  });
});
