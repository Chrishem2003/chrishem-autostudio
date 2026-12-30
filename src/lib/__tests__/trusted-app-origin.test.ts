// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, it } from "bun:test";
import { getTrustedAppOrigin } from "../trusted-app-origin";

describe("trusted OAuth callback origin", () => {
  it("uses the configured canonical HTTPS origin", () => {
    expect(getTrustedAppOrigin("https://autostudio.example.com")).toBe("https://autostudio.example.com");
  });

  it("normalizes a trailing root slash", () => {
    expect(getTrustedAppOrigin("https://autostudio.example.com/")).toBe("https://autostudio.example.com");
  });

  it("allows localhost HTTP for local development only", () => {
    expect(getTrustedAppOrigin("http://localhost:3000")).toBe("http://localhost:3000");
    expect(getTrustedAppOrigin("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
  });

  it("fails closed when the canonical origin is missing or malformed", () => {
    expect(() => getTrustedAppOrigin(undefined)).toThrow("APP_BASE_URL");
    expect(() => getTrustedAppOrigin("not-a-url")).toThrow("valid absolute URL");
  });

  it("rejects insecure remote origins and URL components", () => {
    expect(() => getTrustedAppOrigin("http://autostudio.example.com")).toThrow("trusted HTTPS origin");
    expect(() => getTrustedAppOrigin("https://user:pass@autostudio.example.com")).toThrow("trusted HTTPS origin");
    expect(() => getTrustedAppOrigin("https://autostudio.example.com/path")).toThrow("trusted HTTPS origin");
    expect(() => getTrustedAppOrigin("https://autostudio.example.com/?next=evil")).toThrow("trusted HTTPS origin");
  });
});
