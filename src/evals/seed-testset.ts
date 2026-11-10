import { EvalSetupError, parseEvalData } from './setup-error.js';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '../config/env.js';
import { db } from '../db/client.js';
import { complaints, customers, orders, refunds } from '../db/schema.js';
import { generatedCaseSchema, type GeneratedCase } from './testset.js';

export async function seedTestSet(cases: readonly GeneratedCase[]) {
  if (config.NODE_ENV === 'production')
    throw new EvalSetupError(
      'Refusing to seed an independent test set in production.',
    );
  const validated = parseEvalData(
    z.array(generatedCaseSchema),
    cases,
    'cases.json',
  );
  const ids = new Set<string>();
  const numbers = new Set<string>();
  for (const item of validated) {
    if (
      ids.has(item.id) ||
      numbers.has(item.order.orderNumber) ||
      item.order.alreadyRefundedCents > item.order.amountPaidCents ||
      item.order.amountPaidCents > 2_147_483_647
    ) {
      throw new EvalSetupError(
        'Invalid independent test-set case identifiers or money amounts.',
      );
    }
    ids.add(item.id);
    numbers.add(item.order.orderNumber);
  }
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`TRUNCATE TABLE slack_notifications, emails, sessions, users, agent_runs, refunds, complaints, orders, customers, audit_log RESTART IDENTITY`,
    );
    const seeded: {
      id: string;
      complaintId: string;
      customerId: string;
      orderId: string | null;
    }[] = [];
    for (const item of validated) {
      const customerId = randomUUID();
      const complaintId = randomUUID();
      let orderId: string | null = null;
      await tx.insert(customers).values({
        id: customerId,
        email: `${item.id.toLowerCase()}@testset.invalid`,
      });
      if (item.order.ownership !== 'does_not_exist') {
        let ownerId = customerId;
        if (item.order.ownership === 'other_customer') {
          ownerId = randomUUID();
          await tx.insert(customers).values({
            id: ownerId,
            email: `${item.id.toLowerCase()}-owner@testset.invalid`,
          });
        }
        orderId = randomUUID();
        await tx.insert(orders).values({
          id: orderId,
          orderNumber: item.order.orderNumber,
          customerId: ownerId,
          currency: 'usd',
          amountTotal: item.order.amountPaidCents,
          amountRefunded: item.order.alreadyRefundedCents,
          stripePaymentIntentId: `pi_testset_${item.id}`,
        });
        if (item.order.alreadyRefundedCents > 0) {
          await tx.insert(refunds).values({
            orderId,
            amount: item.order.alreadyRefundedCents,
            currency: 'usd',
            reason: 'Existing refund for independent evaluation',
            status: 'succeeded',
            decidedBy: 'system',
            idempotencyKey: `testset-existing-${item.id}`,
          });
        }
      }
      await tx.insert(complaints).values({
        id: complaintId,
        customerId,
        body: item.complaint,
        orderNumberMentioned:
          item.complaint.match(/\bDSP-\d{4}\b/i)?.[0].toUpperCase() ?? null,
      });
      seeded.push({ id: item.id, complaintId, customerId, orderId });
    }
    return seeded;
  });
}
