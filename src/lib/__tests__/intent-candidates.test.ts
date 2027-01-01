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

  test("does not draft unsupported event triggers as live-ready", () => {
    const plan = planFromIntent("when a Notion page changes, create a task and send an email");
    expect(plan.steps.some((step) => ["trigger.notion", "trigger.email", "trigger.webhook"].includes(step.defId))).toBe(false);
    expect(plan.notes.some((note) => note.includes("event-based trigger is not yet available"))).toBe(true);
  });
});
