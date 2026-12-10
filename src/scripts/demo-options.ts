export class DemoOptionsError extends Error {}
export function demoOptions(
  args: string[],
  provider: 'groq' | 'anthropic' = 'groq',
) {
  let delayMs = provider === 'anthropic' ? 1000 : 15000;
  let skipSeed = false;
  let workerDelivery = false;
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (!flag || seen.has(flag))
      throw new DemoOptionsError('Demo options must be supplied only once.');
    seen.add(flag);
    if (flag === '--skip-seed') skipSeed = true;
    else if (flag === '--worker-delivery') workerDelivery = true;
    else if (flag === '--delay' && /^\d+$/.test(args[i + 1] ?? '')) {
      delayMs = Number(args[++i]);
      if (!Number.isSafeInteger(delayMs) || delayMs > 2_147_483_647)
        throw new DemoOptionsError(
          '--delay must be an integer from 0 to 2147483647 milliseconds.',
        );
    } else
      throw new DemoOptionsError(
        'Usage: pnpm demo:prepare [--delay milliseconds] [--skip-seed] [--worker-delivery].',
      );
  }
  return {
    delayMs,
    ...(skipSeed ? { skipSeed: true } : {}),
    ...(workerDelivery ? { workerDelivery: true } : {}),
  };
}
export function isLlmRunError(error: string | null): boolean {
  return (
    error !== null &&
    (error === 'LLM_BUDGET_REACHED' ||
      error.startsWith('The LLM call failed.') ||
      error.startsWith('Extraction failed:'))
  );
}
