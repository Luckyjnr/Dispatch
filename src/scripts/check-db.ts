import { closeDb, pool } from '../db/client.js';
import { logger } from '../lib/logger.js';

function safeDbError(error: unknown): { code: string } {
  // Only emit known diagnostic codes: driver messages, stacks, and custom
  // properties can contain connection strings or credentials.
  const safeCodes = new Set([
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'ETIMEDOUT',
    'EHOSTUNREACH',
    '28P01',
    '28000',
    '3D000',
    '53300',
    '57P03',
  ]);
  const code =
    error instanceof Error && 'code' in error ? error.code : undefined;
  return {
    code: typeof code === 'string' && safeCodes.has(code) ? code : 'UNKNOWN',
  };
}

try {
  const result = await pool.query<{ ok: number }>('SELECT 1 AS ok');
  if (result.rows[0]?.ok !== 1) throw new Error('Unexpected database response');
  logger.info(
    { result: result.rows[0].ok },
    'Database connectivity check passed',
  );
} catch (error) {
  const err = safeDbError(error);
  logger.error(
    { err },
    'Database connectivity check failed; verify database availability and configuration',
  );
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (error) {
    const err = safeDbError(error);
    logger.error({ err }, 'Failed to close database connections');
    process.exitCode = 1;
  }
}
