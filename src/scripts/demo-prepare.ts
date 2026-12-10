import { checkDemoApprovals } from './demo-checks.js';
import { withDemoTime } from '../db/demo-dates.js';
import { setTimeout as delay } from 'node:timers/promises';
import { config } from '../config/env.js';
import { prepareDemoPayments } from '../db/prepare-demo-payments.js';
import { resetDemoDatabase } from '../db/seed.js';
import { closeDb, db } from '../db/client.js';
import { eq } from 'drizzle-orm';
import { agentRuns, complaints } from '../db/schema.js';
import { runAgent } from '../agent/run-agent.js';
import { providerSettings, createLlmClient } from '../llm/factory.js';
import { payApprovedRefunds } from '../refunds/payout.js';
import { stripeGateway } from '../refunds/stripe-gateway.js';
import {
  demoOptions,
  DemoOptionsError,
  isLlmRunError,
} from './demo-options.js';
import { sendPendingEmails } from '../email/sender.js';
import { sendPendingSlack } from '../slack/sender.js';
import { logger } from '../lib/logger.js';

let completed = 0;
let llmErrors = 0;
try {
  const { delayMs, skipSeed, workerDelivery } = demoOptions(
    process.argv.slice(2),
    config.LLM_PROVIDER,
  );
  if (config.NODE_ENV === 'production')
    throw new Error('Refusing to prepare demo data in production.');

  providerSettings();
  const llm = createLlmClient();
  if (!skipSeed) {
    await resetDemoDatabase();
    await prepareDemoPayments();
  }
  const rows = await db
    .select({ id: complaints.id, createdAt: complaints.createdAt })
    .from(complaints)
    .orderBy(complaints.id);
  for (const [index, row] of rows.entries()) {
    if (index > 0) await delay(delayMs);
    const result = await withDemoTime(row.createdAt, () =>
      runAgent(row.id, llm, { guard: true }),
    );
    const [run] = await db
      .select({ error: agentRuns.error })
      .from(agentRuns)
      .where(eq(agentRuns.id, result.runId));
    if (!run) throw new Error('The saved demo agent run was not found.');
    completed += 1;
    if (isLlmRunError(run.error)) llmErrors += 1;
    const payout = await withDemoTime(row.createdAt, () =>
      payApprovedRefunds(stripeGateway),
    );
    logger.info(payout, 'Paid approved demo refunds');
    logger.info({ complaint: index + 1 }, 'Prepared demo complaint');
  }
  await checkDemoApprovals();
  if (workerDelivery)
    logger.info('Demo email and Slack outboxes are ready for the worker.');
  else {
    const delivery = await sendPendingEmails({ limit: 100 });
    logger.info(delivery, 'Demo customer email delivery completed');
    const slack = await sendPendingSlack({ limit: 100, scriptRun: true });
    logger.info(slack, 'Demo Slack notification delivery completed');
  }
} catch (error) {
  if (error instanceof DemoOptionsError) {
    logger.error({ err: { message: error.message } }, 'Invalid demo options');
  } else {
    const err = {
      errorClass:
        error instanceof Error ? error.constructor.name : 'UnknownError',
    };
    logger.error(
      { err },
      'Demo preparation failed; check configuration and migrations',
    );
  }
  process.exitCode = 1;
} finally {
  logger.info(
    { agentRuns: completed, llmErrors },
    `${String(llmErrors)} agent runs ended with an LLM error.`,
  );
  await closeDb();
}
