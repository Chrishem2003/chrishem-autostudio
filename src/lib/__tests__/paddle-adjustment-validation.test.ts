// @ts-nocheck -- Bun's test runner supplies test types at runtime
import { describe, expect, test } from "bun:test";
import { parsePaddleMinorAmount } from "../paddle-adjustment-validation";

describe("parsePaddleMinorAmount", () => {
  test("parses exact integer minor-unit strings", () => {
    expect(parsePaddleMinorAmount("0")).toBe(0);
    expect(parsePaddleMinorAmount("2900")).toBe(2900);
    expect(parsePaddleMinorAmount("9007199254740991")).toBe(Number.MAX_SAFE_INTEGER);
  });

  test("rejects decimal, exponent, signed, whitespace and non-numeric values", () => {
    for (const value of ["29.00", "2.9e3", "-1", "+1", " 2900", "2900 ", "", "abc", null, 2900]) {
      expect(() => parsePaddleMinorAmount(value)).toThrow("invalid_adjustment_amount_minor");
    }
  });

  test("rejects integers outside JavaScript's safe range", () => {
    expect(() => parsePaddleMinorAmount("9007199254740992"))
      .toThrow("invalid_adjustment_amount_minor");
  });
});
