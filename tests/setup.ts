import { afterAll, beforeEach } from 'vitest';
import { testPool, truncateTables } from './db-helper.js';

beforeEach(truncateTables);
afterAll(async () => {
  await testPool.end();
});
