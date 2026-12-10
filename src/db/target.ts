import { config } from '../config/env.js';
let evalMode = false;
let appMode = false;
export function assertEvalDatabaseIsolated(
  databaseUrl: string,
  evalDatabaseUrl: string,
): void {
  function identity(value: string) {
    const url = new URL(value);
    let host = (
      url.searchParams.get('hostaddr') ??
      url.searchParams.get('host') ??
      url.hostname
    ).toLowerCase();
    if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(host))
      host = 'loopback';
    return JSON.stringify([
      host,
      (url.searchParams.get('port') ?? url.port) || '5432',
      decodeURIComponent(
        url.searchParams.get('database') ??
          url.searchParams.get('dbname') ??
          url.pathname.slice(1),
      ),
    ]);
  }
  if (identity(databaseUrl) === identity(evalDatabaseUrl))
    throw new Error(
      'EVAL_DATABASE_URL must use a different database from DATABASE_URL.',
    );
}
export function enableEvalDatabase(): void {
  if (appMode)
    throw new Error('The application database is required for this process.');
  assertEvalDatabaseIsolated(config.DATABASE_URL, config.EVAL_DATABASE_URL);
  evalMode = true;
}
export function enableAppDatabase(): void {
  if (evalMode)
    throw new Error(
      'Cannot use the application database after enabling evaluations.',
    );
  assertEvalDatabaseIsolated(config.DATABASE_URL, config.EVAL_DATABASE_URL);
  appMode = true;
}
export function databaseConnectionUrl(): string {
  if (appMode) return config.DATABASE_URL;
  if (evalMode) return config.EVAL_DATABASE_URL;
  return config.NODE_ENV === 'test'
    ? config.TEST_DATABASE_URL
    : config.DATABASE_URL;
}
