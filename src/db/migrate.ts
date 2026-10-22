import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { closeDb, db } from './client.js';
import { logger } from '../lib/logger.js';

try {
  await migrate(db, {
    migrationsFolder: fileURLToPath(new URL('../../drizzle', import.meta.url)),
  });
  logger.info('Database migrations completed');
} catch {
  logger.error(
    'Database migration failed; check database availability and migration SQL',
  );
  process.exitCode = 1;
} finally {
  await closeDb();
}
