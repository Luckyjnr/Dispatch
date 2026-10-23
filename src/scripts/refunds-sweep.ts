import { closeDb } from '../db/client.js';
import { logger } from '../lib/logger.js';
import { reconcileProcessingRefunds } from '../refunds/service.js';
import { stripeGateway } from '../refunds/stripe-gateway.js';

try {
  const counts = await reconcileProcessingRefunds(stripeGateway);
  logger.info(counts, 'Refund reconciliation completed');
} catch (err) {
  logger.error({ err }, 'Refund reconciliation failed');
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (err) {
    logger.error(
      { err },
      'Failed to close database connections after reconciliation',
    );
    process.exitCode = 1;
  }
}
