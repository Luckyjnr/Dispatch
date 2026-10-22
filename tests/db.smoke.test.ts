import pg from 'pg';
import { expect, test } from 'vitest';
import { config } from '../src/config/env.js';

test('test database responds to SELECT 1', async () => {
  const pool = new pg.Pool({
    connectionString: config.TEST_DATABASE_URL,
    connectionTimeoutMillis: 5_000,
  });
  try {
    const result = await pool.query<{ ok: number }>('SELECT 1 AS ok');
    expect(result.rows).toEqual([{ ok: 1 }]);
  } finally {
    await pool.end();
  }
});
