export function stripeSyncOptions(args: string[]) {
  if (args.length === 0) return { fresh: false };
  if (args.length === 1 && args[0] === '--fresh') return { fresh: true };
  throw new Error('Usage: pnpm stripe:sync [--fresh].');
}
