import { closeDb } from '../db/client.js';
import { sendPendingSlack } from '../slack/sender.js';
import { logger } from '../lib/logger.js';
try {
  const counts = await sendPendingSlack({ scriptRun: true });
  if (!counts.notConfigured)
    logger.info(counts, 'Slack notification delivery completed');
  if (counts.pending > 0 || counts.failed > 0) process.exitCode = 1;
} catch (error) {
  logger.error(
    {
      err: {
        errorClass:
          error instanceof Error ? error.constructor.name : 'UnknownError',
      },
    },
    'Slack delivery failed; check configuration and migrations',
  );
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (error) {
    logger.error(
      {
        err: {
          errorClass:
            error instanceof Error ? error.constructor.name : 'UnknownError',
        },
      },
      'Slack sender database cleanup failed',
    );
    process.exitCode = 1;
  }
}
