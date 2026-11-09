import { expect, test, vi } from 'vitest';
import { seedDatabase } from '../src/db/seed.js';
import { orders, refunds } from '../src/db/schema.js';
import { testDb } from './db-helper.js';
const fake = vi.hoisted(() => ({
  payments:
    vi.fn<
      (
        input: { amount: number; currency: string },
        options: { idempotencyKey: string },
      ) => Promise<unknown>
    >(),
  refunds: vi.fn<(input: { amount: number }) => Promise<unknown>>(),
}));
vi.mock('../src/lib/stripe.js', () => ({
  stripe: {
    paymentIntents: { create: fake.payments },
    refunds: { create: fake.refunds },
  },
}));
import { prepareDemoPayments } from '../src/db/prepare-demo-payments.js';
test('demo preparation uses fresh test payments and matches the already paid seed refund', async () => {
  let created = 0;
  fake.payments.mockImplementation(
    (input: { amount: number; currency: string }) =>
      Promise.resolve({
        id: `pi_demo_${String(++created)}`,
        amount: input.amount,
        currency: input.currency,
        status: 'succeeded',
        livemode: false,
      }),
  );
  fake.refunds.mockImplementation((input: { amount: number }) =>
    Promise.resolve({
      id: `re_demo_${String(created)}`,
      amount: input.amount,
      currency: 'usd',
      status: 'succeeded',
    }),
  );
  await seedDatabase();
  await prepareDemoPayments();
  const first = await testDb.select().from(orders).orderBy(orders.id);
  const firstKeys: unknown[] = fake.payments.mock.calls.map((call) => call[1]);
  await seedDatabase();
  await prepareDemoPayments();
  const second = await testDb.select().from(orders).orderBy(orders.id);
  expect(first).toHaveLength(20);
  expect(
    second.every(
      (order, i) =>
        order.stripePaymentIntentId !== first[i]?.stripePaymentIntentId,
    ),
  ).toBe(true);
  expect(fake.payments).toHaveBeenCalledTimes(40);
  expect(fake.refunds).toHaveBeenCalledTimes(2);
  expect(fake.payments.mock.calls.slice(20).map((call) => call[1])).not.toEqual(
    firstKeys,
  );
  expect(fake.payments).toHaveBeenCalledWith(
    expect.objectContaining({
      payment_method: 'pm_card_visa',
      confirm: true,
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
    }),
    firstKeys[0],
  );
  expect((await testDb.select().from(refunds))[0]?.stripeRefundId).toMatch(
    /^re_demo_/,
  );
});
