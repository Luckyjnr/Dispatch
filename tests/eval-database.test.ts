import { afterEach, expect, test, vi } from 'vitest';
import {
  assertEvalDatabaseIsolated,
  databaseConnectionUrl,
} from '../src/db/target.js';
import { config } from '../src/config/env.js';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});
test.each([
  [
    'postgresql://user:password@localhost/app',
    'postgresql://user:password@localhost/app',
  ],
  [
    'postgresql://user:password@localhost/app',
    'postgres://other:different@127.0.0.1:5432/app',
  ],
])(
  'eval startup refuses the app database without exposing URLs',
  (app, evaluation) => {
    expect(() => {
      assertEvalDatabaseIsolated(app, evaluation);
    }).toThrow(
      'EVAL_DATABASE_URL must use a different database from DATABASE_URL.',
    );
  },
);
test('a different database on the same server is allowed', () => {
  expect(() => {
    assertEvalDatabaseIsolated(
      'postgresql://user:password@localhost/app',
      'postgresql://user:password@localhost/dispatch_eval',
    );
  }).not.toThrow();
});
test('normal processes retain the app/test database target', () => {
  expect(databaseConnectionUrl()).toBe(
    config.NODE_ENV === 'test' ? config.TEST_DATABASE_URL : config.DATABASE_URL,
  );
});
test.each(['eval-agent', 'eval-extract', 'eval-testset', 'llm-check'] as const)(
  '%s bootstrap refuses before importing any pool or implementation',
  async (name) => {
    vi.resetModules();
    vi.stubEnv('EVAL_DATABASE_URL', config.DATABASE_URL);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const before = process.exitCode;
    try {
      const { runEvalScript } = await import('../src/evals/bootstrap.js');
      await runEvalScript(name);
      expect(process.exitCode).toBe(1);
      const message =
        'EVAL_DATABASE_URL must use a different database from DATABASE_URL.';
      expect(log).toHaveBeenCalledExactlyOnceWith(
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
    } finally {
      process.exitCode = before;
      log.mockRestore();
    }
  },
);
test('eval target selects EVAL_DATABASE_URL rather than the app URL', async () => {
  vi.resetModules();
  const target = await import('../src/db/target.js');
  target.enableEvalDatabase();
  expect(target.databaseConnectionUrl()).toBe(config.EVAL_DATABASE_URL);
});

test.each([false, true])(
  'missing eval database reports the exact safe creation command (wrapped: %s)',
  async (wrapped) => {
    const { evalSetupErrorMessage } = await import('../src/evals/bootstrap.js');
    const failure = Object.assign(
      new Error('private URL postgresql://user:secret@server/db'),
      { code: '3D000' },
    );
    const error = wrapped
      ? new Error('private query', { cause: failure })
      : failure;
    expect(evalSetupErrorMessage(error)).toBe(
      `The eval database does not exist. Create it once with: docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "CREATE DATABASE dispatch_eval;"'`,
    );
  },
);
test.each(['28P01', '42501'])(
  'other Postgres failures report only the safe code %s',
  async (code) => {
    const { evalSetupErrorMessage } = await import('../src/evals/bootstrap.js');
    const error = new Error('private query URL', {
      cause: Object.assign(new Error('postgresql://user:secret@server/db'), {
        code,
      }),
    });
    expect(evalSetupErrorMessage(error)).toBe(
      `The isolated eval could not start. Check EVAL_DATABASE_URL and its migrations. Postgres error code: ${code}.`,
    );
  },
);
test('untrusted codes and cyclic causes cannot expose error values', async () => {
  const { evalSetupErrorMessage } = await import('../src/evals/bootstrap.js');
  const error: { code: string; message: string; cause?: unknown } = {
    code: 'postgresql://user:secret@server/db',
    message: 'private',
  };
  error.cause = error;
  expect(evalSetupErrorMessage(error)).toBe(
    'The isolated eval could not start. Check EVAL_DATABASE_URL and its migrations.',
  );
});

test('MCP pins the application database and cannot switch to evaluations', async () => {
  vi.resetModules();
  const target = await import('../src/db/target.js');
  target.enableAppDatabase();
  expect(target.databaseConnectionUrl()).toBe(config.DATABASE_URL);
  expect(() => {
    target.enableEvalDatabase();
  }).toThrow('The application database is required for this process.');
});
