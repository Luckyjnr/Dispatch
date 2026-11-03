import { serve } from '@hono/node-server';
import { app } from './app.js';
import { config } from '../config/env.js';
import { closeDb } from '../db/client.js';
import { logger } from '../lib/logger.js';

const server = serve({ fetch: app.fetch, port: config.API_PORT }, () => {
  logger.info({ port: config.API_PORT }, 'Dispatch API is listening');
});
server.on('error', (err) => {
  logger.error({ err }, 'API server failed');
  process.exitCode = 1;
});
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => {
    void closeDb().catch((err: unknown) => {
      logger.error({ err }, 'Failed to close the API database pool');
      process.exitCode = 1;
    });
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
