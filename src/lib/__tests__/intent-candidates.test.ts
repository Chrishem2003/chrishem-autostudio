// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { candidatesFor, planFromIntent } from "../intent";
import { getConnectorActionForNode } from "../connector-manifests";

describe("candidatesFor", () => {
  test("always supplies a trigger, action, and output candidate", () => {
    const candidates = candidatesFor("do something unusual with a custom system");
    expect(candidates.some((candidate) => candidate.kind === "trigger")).toBe(true);
    expect(candidates.some((candidate) => candidate.kind === "action")).toBe(true);
    expect(candidates.some((candidate) => candidate.kind === "output")).toBe(true);
  });

  test("keeps the candidate list within the requested capacity", () => {
    expect(candidatesFor("process customer requests", 5)).toHaveLength(5);
    expect(candidatesFor("process customer requests", 1)).toHaveLength(3);
    expect(candidatesFor("process customer requests", 500).length).toBeLessThanOrEqual(80);
    expect(candidatesFor("process customer requests", 500).length).toBeGreaterThanOrEqual(3);
  });

  test("does not return duplicate identifiers", () => {
    const candidates = candidatesFor("send email and save a report", 80);
    expect(new Set(candidates.map((candidate) => candidate.id)).size).toBe(candidates.length);
  });

  test("offers reviewed executable connectors and excludes catalog-only app actions", () => {
    const candidates = candidatesFor("summarise new Notion tasks and post to Slack", 80);
    expect(candidates.some((candidate) => candidate.tool === "Slack")).toBe(true);
    expect(candidates.some((candidate) => candidate.tool === "Notion")).toBe(false);
    expect(candidates.filter((candidate) => candidate.kind === "trigger")
      .every((candidate) => ["trigger.manual", "trigger.schedule"].includes(candidate.id))).toBe(true);
    expect(candidates.filter((candidate) => candidate.kind === "action")
      .every((candidate) => Boolean(getConnectorActionForNode(candidate.id, candidate.tool)))).toBe(true);
  });


  test("does not insert unsupported approval or durable wait nodes", () => {
    const approval = planFromIntent("when a customer asks for a refund, get manager approval then send an email");
    expect(approval.steps.some((step) => step.defId === "logic.approval")).toBe(false);
    expect(approval.notes.some((note) => note.includes("Human approval is not yet a durable live execution step"))).toBe(true);

    const delayed = planFromIntent("wait 30 minutes then send an email");
    expect(delayed.steps.some((step) => step.defId === "logic.delay")).toBe(false);
    expect(delayed.notes.some((note) => note.includes("Durable wait/resume is not yet implemented"))).toBe(true);
  });

  test("uses a supported manual trigger as the fallback candidate", () => {
    const candidates = candidatesFor("do something unusual with a custom system");
    expect(candidates.find((candidate) => candidate.kind === "trigger")?.id).toBe("trigger.manual");
  });
\n  test("does not draft unsupported event triggers as live-ready", () => {
    const plan = planFromIntent("when a Notion page changes, create a task and send an email");
    expect(plan.steps.some((step) => ["trigger.notion", "trigger.email", "trigger.webhook"].includes(step.defId))).toBe(false);
    expect(plan.notes.some((note) => note.includes("event-based trigger is not yet available"))).toBe(true);
  });
});
