// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, it } from "bun:test";
import { getActionCapabilityInventory } from "../connector-manifests";
import { NODES } from "../automation-catalog";

describe("action capability inventory", () => {
  it("classifies every catalogue action without treating catalogue presence as live support", () => {
    const inventory = getActionCapabilityInventory();
    const actionIds = Object.values(NODES).filter((node) => node.kind === "action").map((node) => node.id);
    const inventoryIds = inventory.map((item) => item.nodeId);

    expect(new Set(inventoryIds).size).toBe(inventoryIds.length);
    for (const id of actionIds) expect(inventoryIds).toContain(id);
    for (const item of inventory) expect(item.capabilityLabel.length).toBeGreaterThan(0);
  });

  it("exposes only the reviewed Gmail, chat-webhook and HTTP execution contracts", () => {
    const inventory = getActionCapabilityInventory();
    const gmail = inventory.find((item) => item.nodeId === "action.gmail");
    const slack = inventory.find((item) => item.nodeId === "action.slack");
    const http = inventory.find((item) => item.nodeId === "action.http");
    const hubspot = inventory.find((item) => item.nodeId === "action.crm");

    expect(gmail).toMatchObject({
      status: "user-verification-required",
      connectorId: "google_mail",
      actionId: "gmail.send_email",
      verification: "user-initiated-test-send",
    });
    expect(slack).toMatchObject({
      status: "deployment-gated",
      connectorId: "chat_webhooks",
      actionId: "chat.post_message",
    });
    expect(http).toMatchObject({
      status: "deployment-gated",
      connectorId: "http_request",
      actionId: "http.request",
    });
    expect(hubspot).toMatchObject({
      status: "catalog-only",
      connectorId: null,
      actionId: null,
    });
  });

  it("does not leak workflow configuration, credentials or provider response data", () => {
    const serialized = JSON.stringify(getActionCapabilityInventory());
    expect(serialized).not.toMatch(/access.?token|refresh.?token|client.?secret|webhook.?url/i);
    expect(serialized).not.toContain("user@example.com");
  });

  it("returns a deterministic sorted inventory", () => {
    const inventory = getActionCapabilityInventory();
    expect(inventory).toEqual([...inventory].sort((a, b) =>
      a.tool.localeCompare(b.tool) || a.label.localeCompare(b.label) || a.nodeId.localeCompare(b.nodeId),
    ));
  });
});
