/** Pure credit maths. 1 credit = USD 0.001 of AI use at the selling rate. */
export type AiRates = { inputUsdPerMTok: number; outputUsdPerMTok: number; markup: number };

export function creditsFor(rates: AiRates, inputTokens: number, outputTokens: number): number {
  const providerUsd = (inputTokens * rates.inputUsdPerMTok + outputTokens * rates.outputUsdPerMTok) / 1_000_000;
  return Math.max(1, Math.ceil(providerUsd * rates.markup * 1000 - 1e-9));
}

/** A byte is never more than one token, so this cannot under-estimate the input. */
export function inputTokenCeiling(messages: Array<{ content: string }>): number {
  return messages.reduce((sum, m) => sum + new TextEncoder().encode(m.content).length + 10, 20);
}
