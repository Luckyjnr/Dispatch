import { pool } from '../db/client.js';
import { logger } from '../lib/logger.js';
import { reconcileProcessingRefunds } from '../refunds/service.js';
import { payApprovedRefunds } from '../refunds/payout.js';
import { stripeGateway } from '../refunds/stripe-gateway.js';
import { sendPendingEmails } from '../email/sender.js';
import { sendPendingSlack } from '../slack/sender.js';
import { createWorker, safeWorkerError } from './runner.js';

const worker = createWorker({
  pool,
  log: logger,
  jobs: {
    reconcile: () => reconcileProcessingRefunds(stripeGateway),
    payout: () => payApprovedRefunds(stripeGateway),
    email: () => sendPendingEmails(),
    slack: () => sendPendingSlack({ maxWaitMs: 0 }),
  },
});
const timer = setInterval(() => {
  void worker.tick();
}, 30_000);
void worker.tick();
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  void worker.shutdown().catch((error: unknown) => {
    logger.error(safeWorkerError(error), 'Worker shutdown failed');
    process.exitCode = 1;
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
