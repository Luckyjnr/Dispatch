import { sql } from 'drizzle-orm';
import type { db } from './client.js';
import {
  slackNotifications,
  emails,
  sessions,
  users,
  agentRuns,
  refunds,
  complaints,
  orders,
  customers,
  auditLog,
} from './schema.js';
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function resetDemoTables(tx: Transaction) {
  // Preserve the billing ledger across reseeds. Its run links become null on delete.
  // TRUNCATE would require clearing llm_calls too, defeating the daily budget.
  for (const table of [
    slackNotifications,
    emails,
    sessions,
    users,
    agentRuns,
    refunds,
    complaints,
    orders,
    customers,
    auditLog,
  ])
    await tx.execute(sql`DELETE FROM ${table}`);
  await tx.execute(sql`ALTER TABLE audit_log ALTER COLUMN id RESTART WITH 1`);
}
