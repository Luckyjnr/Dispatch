import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { databaseConnectionUrl } from './target.js';
import { logger } from '../lib/logger.js';
import * as schema from './schema.js';

export const pool = new pg.Pool({
  connectionString: databaseConnectionUrl(),
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  logger.error({ err }, 'Unexpected idle PostgreSQL connection error');
});

export const db = drizzle(pool, { schema });

export async function closeDb(): Promise<void> {
  await pool.end();
}
