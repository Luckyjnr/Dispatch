import { closeDb } from '../db/client.js';
import { logger } from '../lib/logger.js';
import { payApprovedRefunds } from '../refunds/payout.js';
import { stripeGateway } from '../refunds/stripe-gateway.js';
try {
  const counts = await payApprovedRefunds(stripeGateway);
  logger.info(counts, 'Refund payout completed');
  if (counts.failed > 0) process.exitCode = 1;
} catch (error) {
  logger.error(
    {
      err: {
        errorClass:
          error instanceof Error ? error.constructor.name : 'UnknownError',
      },
    },
    'Refund payout failed',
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
      'Failed to close database connections after payout',
    );
    process.exitCode = 1;
  }
}
