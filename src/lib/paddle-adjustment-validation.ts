/**
 * Parse Paddle's integer minor-unit amount without accepting decimal or
 * exponent notation. Provider amounts are strings; conversion is allowed
 * only after the exact integer representation has been validated.
 */
export function parsePaddleMinorAmount(value: unknown): number {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new Error("invalid_adjustment_amount_minor");
  }
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error("invalid_adjustment_amount_minor");
  }
  return amount;
}
