import { expect, test } from 'vitest';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../src/db/schema.js';
import { testDb } from './db-helper.js';

async function snapshot() {
  return {
    customers: await testDb.select().from(customers).orderBy(customers.id),
    orders: await testDb.select().from(orders).orderBy(orders.id),
    complaints: await testDb.select().from(complaints).orderBy(complaints.id),
    refunds: await testDb.select().from(refunds).orderBy(refunds.id),
    audit: await testDb.select().from(auditLog).orderBy(auditLog.id),
    runs: await testDb.select().from(agentRuns).orderBy(agentRuns.id),
  };
}

test('seed import is inert and repeated calls reset all data including agent runs', async () => {
  const { seedDatabase } = await import('../src/db/seed.js');
  expect(await testDb.select().from(orders)).toHaveLength(0);
  await seedDatabase();
  const first = await snapshot();
  expect(first.customers).toHaveLength(8);
  expect(first.orders).toHaveLength(20);
  expect(first.complaints).toHaveLength(20);
  expect(first.refunds).toHaveLength(1);
  expect(first.audit).toHaveLength(1);
  await testDb.insert(agentRuns).values({
    complaintId: '30000000-0000-4000-8000-000000000001',
    outcome: 'no_refund',
  });
  await seedDatabase();
  expect(await snapshot()).toEqual(first);
});
