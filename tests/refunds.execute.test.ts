import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { config } from '../src/config/env.js';
import { auditLog, customers, orders, refunds } from '../src/db/schema.js';
import {
  approveRefund,
  executeRefund,
  reconcileProcessingRefunds,
  rejectRefund,
  requestRefund,
} from '../src/refunds/service.js';
import type { RefundGateway } from '../src/refunds/gateway.js';
import { testDb } from './db-helper.js';
import { FakeGateway } from './fakes/fake-gateway.js';

async function fixture(pending = false) {
  const id = randomUUID();
  const customerId = randomUUID();
  const amount = pending ? config.APPROVAL_THRESHOLD_CENTS + 1 : 1000;
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.com` });
  await testDb.insert(orders).values({
    id,
    customerId,
    orderNumber: `TEST-${id}`,
    amountTotal: Math.max(amount, 9500),
    stripePaymentIntentId: `pi_fake_${id}`,
  });
  const input = {
    orderId: id,
    amount,
    reason: 'Damaged item',
    decidedBy: 'agent' as const,
  };
  const refund = await requestRefund(input);
  return { refund, input };
}

async function balance(orderId: string) {
  const [order] = await testDb
    .select()
    .from(orders)
    .where(eq(orders.id, orderId));
  return order?.amountRefunded;
}

async function actions(refundId: string) {
  return (
    await testDb.select().from(auditLog).where(eq(auditLog.entityId, refundId))
  ).map((row) => row.action);
}

test('approved refund succeeds and saves the Stripe id', async () => {
  const { refund } = await fixture();
  const gateway = new FakeGateway();
  const paid = await executeRefund(refund.id, gateway);
  expect(paid).toMatchObject({
    status: 'succeeded',
    stripeRefundId: 're_fake_1',
  });
  expect(gateway.creates).toBe(1);
  expect(await balance(refund.orderId)).toBe(refund.amount);
  expect(await actions(refund.id)).toEqual([
    'refund.requested',
    'refund.processing',
    'refund.succeeded',
  ]);
});

test('executing twice calls the gateway once', async () => {
  const { refund } = await fixture();
  const gateway = new FakeGateway();
  await executeRefund(refund.id, gateway);
  expect((await executeRefund(refund.id, gateway))?.status).toBe('succeeded');
  expect(gateway.creates).toBe(1);
  expect(gateway.calls).toBe(1);
});

test('five concurrent executions claim the refund only once', async () => {
  const { refund } = await fixture();
  const gateway = new FakeGateway();
  await Promise.all(
    Array.from({ length: 5 }, () => executeRefund(refund.id, gateway)),
  );
  expect(gateway.creates).toBe(1);
  expect(gateway.calls).toBe(1);
  expect(
    (await actions(refund.id)).filter(
      (action) => action === 'refund.processing',
    ),
  ).toHaveLength(1);
});

test('pending approval never calls the gateway', async () => {
  const { refund } = await fixture(true);
  const gateway = new FakeGateway();
  expect((await executeRefund(refund.id, gateway))?.status).toBe(
    'pending_approval',
  );
  expect(gateway.calls).toBe(0);
});

test('definite decline releases the reservation and permits a new request', async () => {
  const { refund, input } = await fixture();
  const gateway = new FakeGateway();
  gateway.mode = 'decline';
  const failed = await executeRefund(refund.id, gateway);
  expect(failed?.status).toBe('failed');
  expect(failed?.failureReason).toBeTruthy();
  expect(await balance(refund.orderId)).toBe(0);
  expect(await actions(refund.id)).toContain('refund.failed');
  expect((await requestRefund(input)).status).toBe('approved');
});

test('timeout keeps processing and the full reservation', async () => {
  const { refund } = await fixture();
  const gateway = new FakeGateway();
  gateway.mode = 'timeout';
  expect((await executeRefund(refund.id, gateway))?.status).toBe('processing');
  expect(await balance(refund.orderId)).toBe(refund.amount);
  expect(await actions(refund.id)).toContain('refund.outcome_unknown');
});

test('lost payout reply is recovered by finding the refund without paying twice', async () => {
  const { refund } = await fixture();
  const gateway = new FakeGateway();
  gateway.mode = 'pay_then_lose_reply';
  expect((await executeRefund(refund.id, gateway))?.status).toBe('processing');
  expect(await reconcileProcessingRefunds(gateway, { olderThanMs: 0 })).toEqual(
    { succeeded: 1, failed: 0, stillProcessing: 0 },
  );
  expect(gateway.creates).toBe(1);
  expect(gateway.calls).toBe(1);
  expect(await balance(refund.orderId)).toBe(refund.amount);
});

test('sweep retries an unseen refund with its original idempotency key', async () => {
  const { refund } = await fixture();
  const gateway = new FakeGateway();
  gateway.mode = 'timeout';
  await executeRefund(refund.id, gateway);
  gateway.mode = 'succeed';
  expect(await reconcileProcessingRefunds(gateway, { olderThanMs: 0 })).toEqual(
    { succeeded: 1, failed: 0, stillProcessing: 0 },
  );
  expect(gateway.keys).toEqual([refund.idempotencyKey, refund.idempotencyKey]);
  expect(gateway.creates).toBe(1);
});

test('sweep skips recent processing refunds', async () => {
  const { refund } = await fixture();
  const gateway = new FakeGateway();
  gateway.mode = 'timeout';
  await executeRefund(refund.id, gateway);
  expect(await reconcileProcessingRefunds(gateway)).toEqual({
    succeeded: 0,
    failed: 0,
    stillProcessing: 0,
  });
  expect(gateway.finds).toBe(0);
  expect(gateway.calls).toBe(1);
});

test('approval records the reviewer and refuses another approval', async () => {
  const { refund } = await fixture(true);
  const approved = await approveRefund(refund.id, 'reviewer@example.com');
  expect(approved).toMatchObject({
    status: 'approved',
    approvedBy: 'reviewer@example.com',
  });
  expect(approved.approvedAt).toBeInstanceOf(Date);
  expect(await actions(refund.id)).toContain('refund.approved');
  await expect(approveRefund(refund.id, 'other')).rejects.toMatchObject({
    code: 'INVALID_STATUS',
  });
});

test('rejection releases once and refuses another rejection', async () => {
  const { refund } = await fixture(true);
  expect((await rejectRefund(refund.id, 'reviewer')).status).toBe('rejected');
  expect(await balance(refund.orderId)).toBe(0);
  expect(await actions(refund.id)).toContain('refund.rejected');
  await expect(rejectRefund(refund.id, 'reviewer')).rejects.toMatchObject({
    code: 'INVALID_STATUS',
  });
  expect(await balance(refund.orderId)).toBe(0);
});

test('failed provider result releases funds and saves its id', async () => {
  const { refund } = await fixture();
  const gateway: RefundGateway = {
    createRefund: () => Promise.resolve({ id: 're_failed', status: 'failed' }),
    findRefund: () => Promise.resolve(null),
  };
  expect(await executeRefund(refund.id, gateway)).toMatchObject({
    status: 'failed',
    stripeRefundId: 're_failed',
  });
  expect(await balance(refund.orderId)).toBe(0);
});

test('pending provider result keeps funds reserved', async () => {
  const { refund } = await fixture();
  const gateway: RefundGateway = {
    createRefund: () =>
      Promise.resolve({ id: 're_pending', status: 'pending' }),
    findRefund: () => Promise.resolve(null),
  };
  expect((await executeRefund(refund.id, gateway))?.status).toBe('processing');
  expect(await balance(refund.orderId)).toBe(refund.amount);
});

test('concurrent sweeps cannot release the same reservation twice', async () => {
  const { refund } = await fixture();
  const timeout = new FakeGateway();
  timeout.mode = 'timeout';
  await executeRefund(refund.id, timeout);
  const gateway: RefundGateway = {
    createRefund: () => Promise.reject(new Error('Unexpected create')),
    findRefund: () => Promise.resolve({ id: 're_failed', status: 'failed' }),
  };
  await Promise.all(
    Array.from({ length: 5 }, () =>
      reconcileProcessingRefunds(gateway, { olderThanMs: 0 }),
    ),
  );
  expect(await balance(refund.orderId)).toBe(0);
  expect(
    (await actions(refund.id)).filter((action) => action === 'refund.failed'),
  ).toHaveLength(1);
});

test('database failure after payout leaves processing and does not release funds', async () => {
  const first = await fixture();
  await executeRefund(first.refund.id, new FakeGateway());
  const second = await fixture();
  // A different fake starts its ids at re_fake_1, provoking the Stripe-id
  // uniqueness constraint after the provider has reported a successful payout.
  await expect(
    executeRefund(second.refund.id, new FakeGateway()),
  ).rejects.toMatchObject({
    cause: { code: '23505', constraint: 'refunds_stripe_refund_id_unique' },
  });
  const [stored] = await testDb
    .select()
    .from(refunds)
    .where(eq(refunds.id, second.refund.id));
  expect(stored?.status).toBe('processing');
  expect(await balance(second.refund.orderId)).toBe(second.refund.amount);
  expect(await actions(second.refund.id)).not.toContain('refund.failed');
});
