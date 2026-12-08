export class DemoOptionsError extends Error {}
export function demoOptions(args: string[]) {
  if (args.length === 0) return { delayMs: 15000 };
  if (
    args.length !== 2 ||
    args[0] !== '--delay' ||
    !/^\d+$/.test(args[1] ?? '')
  )
    throw new DemoOptionsError(
      'Usage: pnpm demo:prepare [--delay milliseconds].',
    );
  const delayMs = Number(args[1]);
  if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 2_147_483_647)
    throw new DemoOptionsError(
      '--delay must be an integer from 0 to 2147483647 milliseconds.',
    );
  return { delayMs };
}
export function isLlmRunError(error: string | null): boolean {
  return (
    error !== null &&
    (error === 'LLM_BUDGET_REACHED' ||
      error.startsWith('The LLM call failed.') ||
      error.startsWith('Extraction failed:'))
  );
}
