import type { ProviderName } from './provider.js';
// Micro-USD per ten tokens, using the project's configured prices. Groq is free.
export const modelPrices = {
  'claude-haiku-5-5': { input: 1n, output: 5n },
  'claude-sonnet-5-5': { input: 20n, output: 100n },
} as const;
export function costMicroUsd(
  provider: ProviderName,
  model: string,
  usage: { inputTokens: number; outputTokens: number } | null,
): number {
  if (provider === 'groq') return 0;
  if (!Object.hasOwn(modelPrices, model))
    throw new Error('The Anthropic model has no configured price.');
  if (!usage) return 0;
  if (
    ![usage.inputTokens, usage.outputTokens].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    throw new Error('Token counts must be nonnegative safe integers.');
  const price = modelPrices[model as keyof typeof modelPrices];
  const result =
    (BigInt(usage.inputTokens) * price.input +
      BigInt(usage.outputTokens) * price.output +
      9n) /
    10n;
  if (result > 2147483647n)
    throw new Error('Model cost exceeds the supported range.');
  return Number(result);
}
