import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Set routing before importing any application module: stdout is protocol-only.
process.env.DISPATCH_MCP_STDIO = '1';
const parent = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
process.chdir(basename(parent) === 'dist' ? dirname(parent) : parent);
try {
  const { enableAppDatabase } = await import('../db/target.js');
  enableAppDatabase();
  const { startStdio } = await import('./stdio.js');
  await startStdio();
} catch (error) {
  process.stderr.write(
    JSON.stringify({
      level: 'error',
      errorClass:
        error instanceof Error ? error.constructor.name : 'UnknownError',
      message:
        'Dispatch MCP could not start. Check configuration and migrations.',
    }) + '\n',
  );
  process.exitCode = 1;
}
