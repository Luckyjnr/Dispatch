import { setTimeout as delay } from 'node:timers/promises';
import { config } from '../config/env.js';
import { prepareDemoPayments } from '../db/prepare-demo-payments.js';
import { seedDatabase } from '../db/seed.js';
import { closeDb, db } from '../db/client.js';
import { complaints } from '../db/schema.js';
import { runAgent } from '../agent/run-agent.js';
import { OpenAiCompatibleClient } from '../llm/client.js';
import { getLlmConfig } from '../llm/config.js';
import { payApprovedRefunds } from '../refunds/payout.js';
import { stripeGateway } from '../refunds/stripe-gateway.js';
import { logger } from '../lib/logger.js';

try {
  if (config.NODE_ENV === 'production')
    throw new Error('Refusing to prepare demo data in production.');
  getLlmConfig();
  await seedDatabase();
  await prepareDemoPayments();
  const rows = await db
    .select({ id: complaints.id })
    .from(complaints)
    .orderBy(complaints.id);
  const llm = new OpenAiCompatibleClient();
  for (const [index, row] of rows.entries()) {
    if (index > 0) await delay(6000);
    await runAgent(row.id, llm, { guard: true });
    const payout = await payApprovedRefunds(stripeGateway);
    logger.info(payout, 'Paid approved demo refunds');
    logger.info({ complaint: index + 1 }, 'Prepared demo complaint');
  }
} catch (error) {
  const err = { name: error instanceof Error ? error.name : 'UnknownError' };
  logger.error(
    { err },
    'Demo preparation failed; check configuration and migrations',
  );
  process.exitCode = 1;
} finally {
  await closeDb();
}
