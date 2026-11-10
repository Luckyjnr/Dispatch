import { closeDb } from '../db/client.js';
import { requeueSkippedSlack } from '../slack/requeue.js';
import { logger } from '../lib/logger.js';
try {
  const count = await requeueSkippedSlack();
  logger.info({ count }, 'Skipped Slack notifications requeued');
} catch (error) {
  logger.error(
    {
      err: {
        errorClass:
          error instanceof Error ? error.constructor.name : 'UnknownError',
      },
    },
    'Slack requeue failed',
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
      'Slack requeue database cleanup failed',
    );
    process.exitCode = 1;
  }
}
