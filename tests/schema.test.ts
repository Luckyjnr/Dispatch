import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { customers, orders, refunds } from '../src/db/schema.js';
import { testDb } from './db-helper.js';

async function createOrder(): Promise<string> {
  const customerId = randomUUID();
  const orderId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.com` });
  await testDb.insert(orders).values({
    id: orderId,
    customerId,
    orderNumber: randomUUID(),
    amountTotal: 1000,
  });
  return orderId;
}

function refundValues(orderId: string, idempotencyKey = randomUUID()) {
  return {
    orderId,
    idempotencyKey,
    amount: 100,
    currency: 'usd',
    reason: 'Schema constraint test',
    decidedBy: 'system' as const,
  };
}

// Drizzle wraps the original node-postgres error in its cause.
async function expectConstraint(
  query: PromiseLike<unknown>,
  code: '23505' | '23514',
  constraint: string,
): Promise<void> {
  await expect(query).rejects.toMatchObject({ cause: { code, constraint } });
}

test('rejects a second live refund for the same order', async () => {
  const orderId = await createOrder();
  await testDb.insert(refunds).values(refundValues(orderId));
  await expectConstraint(
    testDb.insert(refunds).values(refundValues(orderId)),
    '23505',
    'refunds_one_live_per_order',
  );
});

test('allows a new refund after the previous refund failed', async () => {
  const orderId = await createOrder();
  await testDb.insert(refunds).values(refundValues(orderId));
  await testDb
    .update(refunds)
    .set({ status: 'failed' })
    .where(eq(refunds.orderId, orderId));
  await testDb.insert(refunds).values(refundValues(orderId));
  const rows = await testDb
    .select({ status: refunds.status })
    .from(refunds)
    .where(eq(refunds.orderId, orderId));
  expect(rows.map((row) => row.status).sort()).toEqual(['failed', 'requested']);
});

test('rejects amount_refunded greater than amount_total', async () => {
  const orderId = await createOrder();
  await expectConstraint(
    testDb
      .update(orders)
      .set({ amountRefunded: 1001 })
      .where(eq(orders.id, orderId)),
    '23514',
    'orders_amount_refunded_bounds',
  );
});

test('rejects a zero refund amount', async () => {
  const orderId = await createOrder();
  await expectConstraint(
    testDb.insert(refunds).values({ ...refundValues(orderId), amount: 0 }),
    '23514',
    'refunds_amount_positive',
  );
});

test('rejects duplicate idempotency keys across different orders', async () => {
  const firstOrderId = await createOrder();
  const secondOrderId = await createOrder();
  const key = randomUUID();
  await testDb.insert(refunds).values(refundValues(firstOrderId, key));
  await expectConstraint(
    testDb.insert(refunds).values(refundValues(secondOrderId, key)),
    '23505',
    'refunds_idempotency_key_unique',
  );
});

test('updates updated_at when a refund status changes', async () => {
  const orderId = await createOrder();
  // A fixed earlier timestamp avoids sleeps and clock-resolution races.
  const initialTimestamp = new Date('2000-01-01T00:00:00.000Z');
  const refundId = randomUUID();
  await testDb.insert(refunds).values({
    ...refundValues(orderId),
    id: refundId,
    updatedAt: initialTimestamp,
  });

  await testDb
    .update(refunds)
    .set({ status: 'processing' })
    .where(eq(refunds.id, refundId));

  const [updated] = await testDb
    .select({ status: refunds.status, updatedAt: refunds.updatedAt })
    .from(refunds)
    .where(eq(refunds.id, refundId));
  expect(updated?.status).toBe('processing');
  expect(updated?.updatedAt.getTime()).toBeGreaterThan(
    initialTimestamp.getTime(),
  );
});
