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
