import { ensureSettings } from '../src/settings/service.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { config } from '../src/config/env.js';
import * as schema from '../src/db/schema.js';

// Never fall back to the application database for test cleanup.
export const testPool = new pg.Pool({
  connectionString: config.TEST_DATABASE_URL,
  connectionTimeoutMillis: 5_000,
});
export const testDb = drizzle(testPool, { schema });

export async function truncateTables(): Promise<void> {
  await testPool.query(
    'TRUNCATE TABLE settings, llm_calls, slack_notifications, emails, sessions, users, agent_runs, refunds, complaints, orders, customers, audit_log RESTART IDENTITY',
  );
  await ensureSettings(testDb);
}
