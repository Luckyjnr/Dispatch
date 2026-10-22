import { closeDb, pool } from '../db/client.js';
import { logger } from '../lib/logger.js';

try {
  const result = await pool.query<{ ok: number }>('SELECT 1 AS ok');
  if (result.rows[0]?.ok !== 1) throw new Error('Unexpected database response');
  logger.info(
    { result: result.rows[0].ok },
    'Database connectivity check passed',
  );
} catch {
  logger.error(
    'Database connectivity check failed; verify database availability and configuration',
  );
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch {
    logger.error('Failed to close database connections');
    process.exitCode = 1;
  }
}
