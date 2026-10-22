import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { config } from '../src/config/env.js';

export default async function setup(): Promise<void> {
  const pool = new pg.Pool({
    connectionString: config.TEST_DATABASE_URL,
    connectionTimeoutMillis: 5_000,
  });
  try {
    await migrate(drizzle(pool), {
      migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
    });
  } finally {
    await pool.end();
  }
}
