// @ts-nocheck -- Bun's test runner supplies test types at runtime.
import { describe, expect, test } from "bun:test";
import { resolvePaddlePortalUrl } from "../paddle-portal";

describe("resolvePaddlePortalUrl", () => {
  test("accepts a Paddle-hosted HTTPS customer portal URL", () => {
    expect(resolvePaddlePortalUrl({
      data: { urls: { general: { overview: "https://customer-portal.paddle.com/cpl_test" } } },
    })).toBe("https://customer-portal.paddle.com/cpl_test");
  });

  test("rejects missing and malformed portal URLs", () => {
    expect(() => resolvePaddlePortalUrl({ data: { urls: {} } })).toThrow("paddle_portal_url_missing");
    expect(() => resolvePaddlePortalUrl({
      data: { urls: { general: { overview: "not-a-url" } } },
    })).toThrow("paddle_portal_url_invalid");
  });

  test("rejects non-HTTPS, credential-bearing and non-Paddle destinations", () => {
    for (const url of [
      "http://customer-portal.paddle.com/session",
      "https://customer-portal.paddle.com.evil.test/session",
      "https://user:pass@customer-portal.paddle.com/session",
      "https://example.com/session",
    ]) {
      expect(() => resolvePaddlePortalUrl({ data: { urls: { general: { overview: url } } } }))
        .toThrow("paddle_portal_url_untrusted");
    }
  });
});
