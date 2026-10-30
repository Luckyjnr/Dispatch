import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { seedTestSet } from '../src/evals/seed-testset.js';
import type { GeneratedCase } from '../src/evals/testset.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../src/db/schema.js';
import { testDb } from './db-helper.js';

// Minimal structural fixtures, with order identifiers as opaque complaint text.
const fixture = (
  number: number,
  ownership: GeneratedCase['order']['ownership'],
  refunded = 0,
): GeneratedCase => ({
  id: `H${String(number).padStart(2, '0')}`,
  order: {
    orderNumber: `DSP-${String(5000 + number)}`,
    amountPaidCents: 10000,
    ownership,
    alreadyRefundedCents: refunded,
  },
  complaint: `DSP-${String(5000 + number)}`,
});

test('seedTestSet handles ownership, missing orders, existing refunds, and complaints', async () => {
  const cases = [
    fixture(1, 'own'),
    fixture(2, 'other_customer'),
    { ...fixture(3, 'does_not_exist'), complaint: 'H03' },
    fixture(4, 'own', 2500),
  ];
  const seeded = await seedTestSet(cases);
  expect(seeded.map((item) => item.id)).toEqual(cases.map((item) => item.id));
  expect(await testDb.select().from(customers)).toHaveLength(5);
  const allOrders = await testDb.select().from(orders);
  expect(allOrders).toHaveLength(3);
  for (const [index, item] of seeded.entries()) {
    const [complaint] = await testDb
      .select()
      .from(complaints)
      .where(eq(complaints.id, item.complaintId));
    expect(complaint).toMatchObject({
      customerId: item.customerId,
      body: cases[index]?.complaint,
      orderNumberMentioned:
        index === 2 ? null : cases[index]?.order.orderNumber,
    });
    const order = allOrders.find((row) => row.id === item.orderId);
    if (index === 2) {
      expect(item.orderId).toBeNull();
      expect(order).toBeUndefined();
    } else {
      expect(order).toMatchObject({
        amountTotal: 10000,
        stripePaymentIntentId: `pi_testset_${item.id}`,
      });
      if (index === 1) expect(order?.customerId).not.toBe(item.customerId);
      else expect(order?.customerId).toBe(item.customerId);
    }
  }
  const [existing] = await testDb.select().from(refunds);
  expect(existing).toMatchObject({
    orderId: seeded[3]?.orderId,
    amount: 2500,
    status: 'succeeded',
    complaintId: null,
  });
  expect(
    allOrders.find((row) => row.id === existing?.orderId)?.amountRefunded,
  ).toBe(2500);
});

test('seeding again clears all application tables including audit and agent runs', async () => {
  const [first] = await seedTestSet([fixture(1, 'own')]);
  if (!first) throw new Error('Missing fixture');
  await testDb.insert(agentRuns).values({ complaintId: first.complaintId });
  await testDb.insert(auditLog).values({
    entityType: 'complaint',
    entityId: first.complaintId,
    action: 'fixture',
    actor: 'system',
  });
  await seedTestSet([fixture(2, 'does_not_exist')]);
  expect(await testDb.select().from(customers)).toHaveLength(1);
  expect(await testDb.select().from(complaints)).toHaveLength(1);
  for (const table of [orders, refunds, agentRuns, auditLog])
    expect(await testDb.select().from(table)).toHaveLength(0);
});

test('invalid cases are refused before existing data is cleared', async () => {
  await seedTestSet([fixture(1, 'own')]);
  await expect(seedTestSet([fixture(2, 'own', 10001)])).rejects.toThrow();
  expect(await testDb.select().from(orders)).toHaveLength(1);
});
