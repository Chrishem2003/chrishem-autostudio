// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { afterEach, describe, expect, test } from "bun:test";
import { decryptConnectionKey, encryptConnectionKey } from "../app-user-connections.server";

const originalSecret = process.env.APP_USER_CONNECTION_KEY_SECRET;

afterEach(() => {
  if (originalSecret === undefined) delete process.env.APP_USER_CONNECTION_KEY_SECRET;
  else process.env.APP_USER_CONNECTION_KEY_SECRET = originalSecret;
});

describe("encrypted connector credentials", () => {
  test("round-trips credentials with a valid AES-256 key", () => {
    process.env.APP_USER_CONNECTION_KEY_SECRET = Buffer.alloc(32, 7).toString("base64");
    const encrypted = encryptConnectionKey("google-oauth:refresh-token-value");
    expect(encrypted).not.toContain("refresh-token-value");
    expect(decryptConnectionKey(encrypted)).toBe("google-oauth:refresh-token-value");
  });

  test("rejects missing, malformed and incorrectly sized encryption keys", () => {
    delete process.env.APP_USER_CONNECTION_KEY_SECRET;
    expect(() => encryptConnectionKey("credential")).toThrow("is not set");

    process.env.APP_USER_CONNECTION_KEY_SECRET = "not-base64!";
    expect(() => encryptConnectionKey("credential")).toThrow("valid base64");

    process.env.APP_USER_CONNECTION_KEY_SECRET = Buffer.alloc(16, 1).toString("base64");
    expect(() => encryptConnectionKey("credential")).toThrow("exactly 32 bytes");
  });

  test("rejects empty and oversized credentials", () => {
    process.env.APP_USER_CONNECTION_KEY_SECRET = Buffer.alloc(32, 3).toString("base64");
    expect(() => encryptConnectionKey("   ")).toThrow("non-empty");
    expect(() => encryptConnectionKey("x".repeat(20_000))).toThrow("supported size");
  });

  test("rejects malformed, truncated and oversized stored ciphertext", () => {
    process.env.APP_USER_CONNECTION_KEY_SECRET = Buffer.alloc(32, 5).toString("base64");
    expect(() => decryptConnectionKey("%%%")).toThrow("invalid encoding");
    expect(() => decryptConnectionKey(Buffer.alloc(12).toString("base64"))).toThrow("invalid size");
    expect(() => decryptConnectionKey(Buffer.alloc(20_000).toString("base64"))).toThrow("invalid size");
  });

  test("rejects tampered ciphertext through authenticated decryption", () => {
    process.env.APP_USER_CONNECTION_KEY_SECRET = Buffer.alloc(32, 9).toString("base64");
    const encrypted = Buffer.from(encryptConnectionKey("credential"), "base64");
    encrypted[encrypted.length - 1] = encrypted[encrypted.length - 1]! ^ 1;
    expect(() => decryptConnectionKey(encrypted.toString("base64"))).toThrow();
  });

  test("rejects credentials encrypted under a different key", () => {
    process.env.APP_USER_CONNECTION_KEY_SECRET = Buffer.alloc(32, 1).toString("base64");
    const encrypted = encryptConnectionKey("credential");
    process.env.APP_USER_CONNECTION_KEY_SECRET = Buffer.alloc(32, 2).toString("base64");
    expect(() => decryptConnectionKey(encrypted)).toThrow();
  });
});
