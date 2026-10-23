import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { config } from '../src/config/env.js';
import { auditLog, customers, orders, refunds } from '../src/db/schema.js';
import { RefundError } from '../src/refunds/errors.js';
import { requestRefund } from '../src/refunds/service.js';
import { testDb } from './db-helper.js';

async function createOrder(
  amountTotal = 9500,
  paid = true,
  amountRefunded = 0,
) {
  const id = randomUUID();
  const customerId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.com` });
  await testDb.insert(orders).values({
    id,
    customerId,
    orderNumber: `TEST-${id}`,
    amountTotal,
    amountRefunded,
    stripePaymentIntentId: paid ? `pi_test_${id}` : null,
  });
  return id;
}

function request(orderId: string, amount = 1000) {
  return requestRefund({
    orderId,
    amount,
    reason: 'Item arrived damaged',
    decidedBy: 'agent',
  });
}

async function snapshot(orderId: string) {
  return {
    orders: await testDb.select().from(orders).where(eq(orders.id, orderId)),
    refunds: await testDb.select().from(refunds),
    audit: await testDb.select().from(auditLog),
  };
}

test('small refund is approved, reserved, and audited', async () => {
  const id = await createOrder();
  const refund = await request(id);
  expect(refund.status).toBe('approved');
  expect(refund.idempotencyKey).toBe(`refund-${refund.id}`);
  const state = await snapshot(id);
  expect(state.orders[0]?.amountRefunded).toBe(1000);
  expect(state.refunds).toHaveLength(1);
  expect(state.audit).toHaveLength(1);
  expect(state.audit[0]).toMatchObject({
    entityType: 'refund',
    entityId: refund.id,
    action: 'refund.requested',
    actor: 'agent',
    data: {
      amount: 1000,
      currency: 'usd',
      order_number: `TEST-${id}`,
      status: 'approved',
      reason: 'Item arrived damaged',
    },
  });
});

test('refund above the threshold requires approval', async () => {
  const amount = config.APPROVAL_THRESHOLD_CENTS + 1;
  const id = await createOrder(amount);
  expect((await request(id, amount)).status).toBe('pending_approval');
  expect((await snapshot(id)).orders[0]?.amountRefunded).toBe(amount);
});

test('refund at the threshold is approved', async () => {
  const amount = config.APPROVAL_THRESHOLD_CENTS;
  const id = await createOrder(amount);
  expect((await request(id, amount)).status).toBe('approved');
});

test('second refund is rejected without changing any rows', async () => {
  const id = await createOrder();
  await request(id);
  const before = await snapshot(id);
  await expect(request(id)).rejects.toMatchObject({ code: 'ALREADY_REFUNDED' });
  expect(await snapshot(id)).toEqual(before);
});

test.each([10000, 5000_00])(
  'rejects amount %i above the order total without saving changes',
  async (amount) => {
    const id = await createOrder(95_00);
    const before = await snapshot(id);
    await expect(request(id, amount)).rejects.toMatchObject({
      code: 'EXCEEDS_BALANCE',
    });
    expect(await snapshot(id)).toEqual(before);
  },
);

test('checks the remaining balance after prior reservations', async () => {
  const id = await createOrder(9500, true, 9000);
  const before = await snapshot(id);
  await expect(request(id, 501)).rejects.toMatchObject({
    code: 'EXCEEDS_BALANCE',
  });
  expect(await snapshot(id)).toEqual(before);
});

test.each([0, -100, 10.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  'rejects invalid amount %s',
  async (amount) => {
    const id = await createOrder();
    const before = await snapshot(id);
    await expect(request(id, amount)).rejects.toMatchObject({
      code: 'INVALID_AMOUNT',
    });
    expect(await snapshot(id)).toEqual(before);
  },
);

test('rejects an unknown order', async () => {
  await expect(request(randomUUID())).rejects.toMatchObject({
    code: 'ORDER_NOT_FOUND',
  });
});

test('rejects an order without a payment', async () => {
  const id = await createOrder(9500, false);
  const before = await snapshot(id);
  await expect(request(id)).rejects.toMatchObject({ code: 'NO_PAYMENT' });
  expect(await snapshot(id)).toEqual(before);
});

test('ten concurrent requests reserve exactly one refund', async () => {
  const id = await createOrder();
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => request(id, 2000)),
  );
  const successful = results.filter((result) => result.status === 'fulfilled');
  const failed = results.filter((result) => result.status === 'rejected');
  expect(successful).toHaveLength(1);
  expect(failed).toHaveLength(9);
  for (const result of failed) {
    expect(result.reason).toBeInstanceOf(RefundError);
    expect(result.reason).toMatchObject({ code: 'ALREADY_REFUNDED' });
  }
  const state = await snapshot(id);
  expect(state.refunds).toHaveLength(1);
  expect(state.refunds[0]?.amount).toBe(2000);
  expect(state.orders[0]?.amountRefunded).toBe(state.refunds[0]?.amount);
  expect(state.audit).toHaveLength(1);
});

test('unrelated database errors roll back and are not converted to refund errors', async () => {
  const id = await createOrder();
  const before = await snapshot(id);
  await expect(
    requestRefund({
      orderId: id,
      amount: 1000,
      reason: 'Damaged item',
      decidedBy: 'agent',
      complaintId: randomUUID(),
    }),
  ).rejects.toMatchObject({
    cause: { code: '23503', constraint: 'refunds_complaint_id_fkey' },
  });
  expect(await snapshot(id)).toEqual(before);
});
