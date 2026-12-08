import { safeProviderMessage } from '../llm/diagnostics.js';

let close: (() => Promise<void>) | undefined;
try {
  const { closeDb } = await import('../db/client.js');
  close = closeDb;
  const { logger } = await import('../lib/logger.js');
  const previousLevel = logger.level;
  logger.level = 'silent';
  try {
    const { createLlmClient } = await import('../llm/factory.js');
    const { checkLlm } = await import('../llm/check.js');
    const { withLlmContext } = await import('../llm/ledger.js');
    // No SDK/provider retries and no extractor retry: exactly one attempt per kind.
    const results = await withLlmContext({ purpose: 'eval' }, () =>
      checkLlm(createLlmClient({ singleAttempt: true })),
    );
    for (const result of results) console.log(JSON.stringify(result));
    if (results.some((result) => !result.ok)) process.exitCode = 1;
  } finally {
    logger.level = previousLevel;
  }
} catch (error) {
  // Startup/configuration errors are ours. Never serialize driver/provider objects.
  const message =
    error instanceof Error &&
    /^(Invalid or missing .*environment variables:|ANTHROPIC_API_KEY is required)/.test(
      error.message,
    )
      ? safeProviderMessage(error.message)
      : 'The model check could not start. Check configuration and migrations.';
  console.log(
    JSON.stringify({
      ok: false,
      status: null,
      error: message,
      tokens: null,
      costMicroUsd: null,
    }),
  );
  process.exitCode = 1;
} finally {
  try {
    await close?.();
  } catch (error) {
    console.log(
      JSON.stringify({
        ok: false,
        status: null,
        error:
          error instanceof Error
            ? 'Database cleanup failed.'
            : 'Database cleanup failed with an unknown error.',
        tokens: null,
        costMicroUsd: null,
      }),
    );
    process.exitCode = 1;
  }
}
