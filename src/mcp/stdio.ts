import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './create-server.js';
import { closeDb } from '../db/client.js';
import { logger } from '../lib/logger.js';

export async function startStdio(): Promise<void> {
  const server = createMcpServer();
  let closing: Promise<void> | undefined;
  function shutdown() {
    closing ??= (async () => {
      await server.close();
      await server.waitForIdle();
      await closeDb();
    })();
    void closing.catch((error: unknown) => {
      logger.error(
        {
          err: {
            errorClass:
              error instanceof Error ? error.constructor.name : 'UnknownError',
          },
        },
        'MCP shutdown failed',
      );
      process.exitCode = 1;
    });
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.once('end', shutdown);
  await server.connect(new StdioServerTransport());
  logger.info('Dispatch MCP ready');
}
