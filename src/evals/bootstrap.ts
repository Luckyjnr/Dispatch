import { fileURLToPath } from 'node:url';
import { config } from '../config/env.js';
import { enableEvalDatabase } from '../db/target.js';
import { EvalSetupError } from './setup-error.js';
export async function runEvalScript(
  name: 'eval-agent' | 'eval-extract' | 'eval-testset' | 'llm-check',
): Promise<void> {
  let close: (() => Promise<void>) | undefined;
  function report(message: string) {
    console.log(
      name === 'llm-check'
        ? JSON.stringify({
            ok: false,
            status: null,
            error: message,
            tokens: null,
            costMicroUsd: null,
          })
        : message,
    );
  }
  try {
    if (name !== 'llm-check' && config.NODE_ENV === 'production') {
      const label =
        name === 'eval-extract'
          ? 'extraction eval'
          : name === 'eval-agent'
            ? 'agent eval'
            : 'independent eval';
      throw new EvalSetupError(`Refusing to run the ${label} in production.`);
    }
    enableEvalDatabase();
    const { db, closeDb } = await import('../db/client.js');
    close = closeDb;
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    await migrate(db, {
      migrationsFolder: fileURLToPath(
        new URL('../../drizzle', import.meta.url),
      ),
    });
    // The implementation owns normal cleanup after loading successfully.
    const load = {
      'eval-agent': () => import('./eval-agent.js'),
      'eval-extract': () => import('./eval-extract.js'),
      'eval-testset': () => import('./eval-testset.js'),
      'llm-check': () => import('./llm-check.js'),
    };
    await load[name]();
    close = undefined;
  } catch (error) {
    const message =
      error instanceof Error &&
      error.message ===
        'EVAL_DATABASE_URL must use a different database from DATABASE_URL.'
        ? error.message
        : error instanceof EvalSetupError
          ? error.message
          : 'The isolated eval could not start. Check EVAL_DATABASE_URL and its migrations.';
    report(message);
    process.exitCode = 1;
  } finally {
    try {
      await close?.();
    } catch (error) {
      report(
        error instanceof Error
          ? 'Eval database cleanup failed.'
          : 'Unknown eval database cleanup failure.',
      );
      process.exitCode = 1;
    }
  }
}
