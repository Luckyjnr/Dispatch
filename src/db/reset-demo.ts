import { ensureSettings } from '../settings/service.js';
import { ne, sql } from 'drizzle-orm';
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
  ])
    await tx.execute(sql`DELETE FROM ${table}`);
  // The approval limit and its change history survive demo resets.
  await tx
    .delete(auditLog)
    .where(ne(auditLog.action, 'settings.approval_limit_changed'));
  if (
    (await tx.select({ id: auditLog.id }).from(auditLog).limit(1)).length === 0
  )
    await tx.execute(sql`ALTER TABLE audit_log ALTER COLUMN id RESTART WITH 1`);
  await ensureSettings(tx);
}
