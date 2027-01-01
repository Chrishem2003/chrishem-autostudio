// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { candidatesFor } from "../intent";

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
    expect(candidatesFor("process customer requests", 500)).toHaveLength(80);
  });

  test("does not return duplicate identifiers", () => {
    const candidates = candidatesFor("send email and save a report", 80);
    expect(new Set(candidates.map((candidate) => candidate.id)).size).toBe(candidates.length);
  });

  test("offers reviewed executable connectors and excludes catalog-only app actions", () => {
    const candidates = candidatesFor("summarise new Notion tasks and post to Slack", 80);
    expect(candidates.some((candidate) => candidate.tool === "Slack")).toBe(true);
    expect(candidates.some((candidate) => candidate.tool === "Notion")).toBe(false);
    expect(candidates.filter((candidate) => candidate.kind === "action")
      .every((candidate) => ["Gmail", "Slack", "HTTP"].includes(candidate.tool))).toBe(true);
  });
});
