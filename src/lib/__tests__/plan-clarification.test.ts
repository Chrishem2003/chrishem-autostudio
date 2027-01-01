// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { nextPlanClarification, type Plan } from "../intent";

describe("nextPlanClarification", () => {
  test("asks one concrete question for the first missing field", async () => {
    const { nextPlanClarification } = await import("../intent");
    const plan: Plan = { intent: "Post a Slack message", source: "local", notes: [], steps: [
      { defId: "trigger.webhook", name: "Webhook", config: {}, reason: "start" },
      { defId: "action.slack", name: "Slack message", config: {}, reason: "notify" },
    ] };
    expect(nextPlanClarification(plan)).toMatchObject({ stepIndex: 0, stepName: "Webhook", fieldKey: "path", fieldLabel: "Path", type: "text" });
  });

  test("returns null when all plan fields are configured", async () => {
    const { nextPlanClarification } = await import("../intent");
    const plan: Plan = { intent: "Post to Slack", source: "local", notes: [], steps: [{
      defId: "action.slack", name: "Slack message", config: { webhook: "https://hooks.slack.com/services/a/b/c", channel: "#ops", message: "Hello" }, reason: "notify",
    }] };
    expect(nextPlanClarification(plan)).toBeNull();
  });
});
