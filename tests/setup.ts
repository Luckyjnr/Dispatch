import { afterAll, beforeEach } from 'vitest';
import { closeDb } from '../src/db/client.js';
import { testPool, truncateTables } from './db-helper.js';

beforeEach(truncateTables);
afterAll(async () => {
  try {
    await testPool.end();
  } finally {
    await closeDb();
  }
});
