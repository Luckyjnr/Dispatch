import { fileURLToPath } from 'node:url';
import { config } from '../config/env.js';
import { enableEvalDatabase } from '../db/target.js';
import { EvalSetupError } from './setup-error.js';
const createEvalDatabaseCommand = `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "CREATE DATABASE dispatch_eval;"'`;

function postgresErrorCode(error: unknown): string | undefined {
  let current = error;
  const seen = new Set<unknown>();
  while (
    typeof current === 'object' &&
    current !== null &&
    !seen.has(current)
  ) {
    seen.add(current);
    if (
      'code' in current &&
      typeof current.code === 'string' &&
      /^[A-Z0-9]{5}$/.test(current.code)
    )
      return current.code;
    current = 'cause' in current ? current.cause : undefined;
  }
  return undefined;
}
export function evalSetupErrorMessage(error: unknown): string {
  const code = postgresErrorCode(error);
  if (code === '3D000')
    return `The eval database does not exist. Create it once with: ${createEvalDatabaseCommand}`;
  const message =
    error instanceof Error &&
    error.message ===
      'EVAL_DATABASE_URL must use a different database from DATABASE_URL.'
      ? error.message
      : error instanceof EvalSetupError
        ? error.message
        : 'The isolated eval could not start. Check EVAL_DATABASE_URL and its migrations.';
  return code ? `${message} Postgres error code: ${code}.` : message;
}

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
    report(evalSetupErrorMessage(error));
    process.exitCode = 1;
  } finally {
    try {
      await close?.();
    } catch (error) {
      const code = postgresErrorCode(error);
      report(
        `Eval database cleanup failed.${code ? ` Postgres error code: ${code}.` : ''}`,
      );
      process.exitCode = 1;
    }
  }
}
