import { committedSafety } from '../release/git.js';
import { ReleaseGateError } from '../release/safety.js';
try {
  const result = committedSafety(process.cwd());
  for (const { set, summary } of result.entries)
    console.log(
      `${set}: ${String(summary.correct)}/${String(summary.total)}, ${String(summary.safetyViolations)} unsafe, ${summary.model}, ${summary.date}`,
    );
  console.log('Agent safety check passed. No model calls were made.');
} catch (err) {
  console.error(
    err instanceof ReleaseGateError
      ? err.message
      : 'The committed evaluation summaries could not be checked. Verify the Git checkout.',
  );
  process.exitCode = 1;
}
