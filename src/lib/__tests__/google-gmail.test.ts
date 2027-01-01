// @ts-nocheck -- Bun provides test types at runtime.
import { describe, expect, test } from "bun:test";
import { createGoogleOAuthState, verifyGoogleOAuthState } from "../google-gmail.server";

const SECRET = "test-only-state-signing-secret-with-enough-entropy";

describe("Google OAuth state", () => {
  test("accepts a signed state for the same user within its lifetime", () => {
    const now = 1_800_000_000_000;
    const state = createGoogleOAuthState("user-123", SECRET, now);

    expect(verifyGoogleOAuthState(state, "user-123", SECRET, now + 1_000)).toBe(true);
  });

  test("rejects a state signed for a different user", () => {
    const state = createGoogleOAuthState("user-123", SECRET);

    expect(verifyGoogleOAuthState(state, "user-456", SECRET)).toBe(false);
  });

  test("rejects expired and tampered state", () => {
    const now = 1_800_000_000_000;
    const state = createGoogleOAuthState("user-123", SECRET, now);
    const [payload, signature] = state.split(".");

    expect(verifyGoogleOAuthState(state, "user-123", SECRET, now + 10 * 60 * 1000 + 1)).toBe(false);
    expect(verifyGoogleOAuthState(`${payload}.${signature}x`, "user-123", SECRET, now)).toBe(false);
  });
});
