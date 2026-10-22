import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { config } from '../config/env.js';
import { logger } from '../lib/logger.js';
import * as schema from './schema.js';

export const pool = new pg.Pool({
  connectionString:
    config.NODE_ENV === 'test' ? config.TEST_DATABASE_URL : config.DATABASE_URL,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', () => {
  logger.error('Unexpected idle PostgreSQL connection error');
  process.exitCode = 1;
});

export const db = drizzle(pool, { schema });

export async function closeDb(): Promise<void> {
  await pool.end();
}
