import { closeDb } from '../db/client.js';
import { sendPendingEmails } from '../email/sender.js';
import { logger } from '../lib/logger.js';
try {
  const counts = await sendPendingEmails();
  logger.info(counts, 'Customer email delivery completed');
  if (counts.failed > 0 || counts.pending > 0) process.exitCode = 1;
} catch (error) {
  logger.error(
    {
      err: {
        errorClass:
          error instanceof Error ? error.constructor.name : 'UnknownError',
      },
    },
    'Customer email delivery failed; check mail configuration and migrations',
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
      'Email sender database cleanup failed',
    );
    process.exitCode = 1;
  }
}
