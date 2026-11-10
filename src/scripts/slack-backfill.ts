import { closeDb } from '../db/client.js';
import { backfillSlackApprovals } from '../slack/backfill.js';
import { logger } from '../lib/logger.js';
try {
  const count = await backfillSlackApprovals();
  logger.info({ count });
} catch (error) {
  logger.error(
    {
      err: {
        errorClass:
          error instanceof Error ? error.constructor.name : 'UnknownError',
      },
    },
    'Slack backfill failed',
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
      'Slack backfill database cleanup failed',
    );
    process.exitCode = 1;
  }
}
