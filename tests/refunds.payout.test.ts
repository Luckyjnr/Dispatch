import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { config } from '../src/config/env.js';
import { customers, orders, refunds } from '../src/db/schema.js';
import { payApprovedRefunds } from '../src/refunds/payout.js';
import { requestRefund } from '../src/refunds/service.js';
import { RefundDeclinedError } from '../src/refunds/gateway.js';
import { logger } from '../src/lib/logger.js';
import { testDb } from './db-helper.js';
import { FakeGateway } from './fakes/fake-gateway.js';
async function fixture(amount = 1000) {
  const customerId = randomUUID();
  const orderId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.test` });
  await testDb
    .insert(orders)
    .values({
      id: orderId,
      customerId,
      orderNumber: `PAYOUT-${orderId}`,
      amountTotal: Math.max(amount, 10000),
      stripePaymentIntentId: `pi_fake_${orderId}`,
    });
  return requestRefund({
    orderId,
    amount,
    reason: 'Damaged item',
    decidedBy: 'agent',
  });
}
test('payout pays approved refunds once, oldest first and respects the limit', async () => {
  const first = await fixture();
  const second = await fixture();
  const gateway = new FakeGateway();
  await testDb
    .update(refunds)
    .set({ createdAt: new Date('2020-01-01') })
    .where(eq(refunds.id, first.id));
  expect(await payApprovedRefunds(gateway, { limit: 1 })).toEqual({
    paid: 1,
    failed: 0,
    stillProcessing: 0,
  });
  expect(gateway.keys).toEqual([first.idempotencyKey]);
  expect(await payApprovedRefunds(gateway)).toEqual({
    paid: 1,
    failed: 0,
    stillProcessing: 0,
  });
  expect(await payApprovedRefunds(gateway)).toEqual({
    paid: 0,
    failed: 0,
    stillProcessing: 0,
  });
  expect(gateway.keys).toEqual([first.idempotencyKey, second.idempotencyKey]);
  expect(gateway.creates).toBe(2);
});
test('pending approval is never sent to the gateway', async () => {
  const refund = await fixture(config.APPROVAL_THRESHOLD_CENTS + 1);
  const gateway = new FakeGateway();
  expect(await payApprovedRefunds(gateway)).toEqual({
    paid: 0,
    failed: 0,
    stillProcessing: 0,
  });
  expect(gateway.calls).toBe(0);
  expect(
    (await testDb.select().from(refunds).where(eq(refunds.id, refund.id)))[0]
      ?.status,
  ).toBe('pending_approval');
});
test('one declined payout does not stop subsequent refunds', async () => {
  await fixture();
  await fixture();
  const gateway = new FakeGateway();
  vi.spyOn(gateway, 'createRefund').mockRejectedValueOnce(
    new RefundDeclinedError(),
  );
  expect(await payApprovedRefunds(gateway)).toEqual({
    paid: 1,
    failed: 1,
    stillProcessing: 0,
  });
  expect(gateway.creates).toBe(1);
});
test('an unexpected failure logs only safe fields and continues without releasing the reservation', async () => {
  const broken = await fixture();
  await fixture();
  await testDb
    .update(orders)
    .set({ stripePaymentIntentId: null })
    .where(eq(orders.id, broken.orderId));
  const spy = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  try {
    expect(await payApprovedRefunds(new FakeGateway())).toEqual({
      paid: 1,
      failed: 0,
      stillProcessing: 1,
    });
    expect(spy).toHaveBeenCalledWith(
      { err: { errorClass: 'RefundError' }, refundId: broken.id },
      'Refund payout could not be completed',
    );
    expect(
      (
        await testDb.select().from(orders).where(eq(orders.id, broken.orderId))
      )[0]?.amountRefunded,
    ).toBe(broken.amount);
  } finally {
    spy.mockRestore();
  }
});
test('concurrent payout workers still create only one gateway refund per request', async () => {
  await fixture();
  await fixture();
  const gateway = new FakeGateway();
  await Promise.all([payApprovedRefunds(gateway), payApprovedRefunds(gateway)]);
  expect(gateway.creates).toBe(2);
  expect(gateway.calls).toBe(2);
});
test('unknown network outcome remains reserved and processing', async () => {
  const refund = await fixture();
  const gateway = new FakeGateway();
  gateway.mode = 'timeout';
  expect(await payApprovedRefunds(gateway)).toEqual({
    paid: 0,
    failed: 0,
    stillProcessing: 1,
  });
  expect(
    (await testDb.select().from(refunds).where(eq(refunds.id, refund.id)))[0]
      ?.status,
  ).toBe('processing');
});
