// @ts-nocheck -- Bun's test runner supplies test types at runtime.
import { describe, expect, test } from "bun:test";
import { amountToMinorUnits } from "@/lib/payment-provider-reconciliation.server";

describe("payment provider amount reconciliation", () => {
  test("converts decimal major units to exact integer minor units", () => {
    expect(amountToMinorUnits("29.00", "USD")).toBe(2900);
    expect(amountToMinorUnits("29", "USD")).toBe(2900);
    expect(amountToMinorUnits("1000", "UGX")).toBe(1000);
    expect(amountToMinorUnits(29.5, "USD")).toBe(2950);
    expect(amountToMinorUnits("29.000", "USD")).toBe(2900);
  });

  test("rejects unsupported currencies, non-decimal input and fractional precision loss", () => {
    expect(() => amountToMinorUnits("29.001", "USD")).toThrow();
    expect(() => amountToMinorUnits("-1", "USD")).toThrow();
    expect(() => amountToMinorUnits("NaN", "USD")).toThrow();
    expect(() => amountToMinorUnits("10", "ZZZ")).toThrow();
  });
});
