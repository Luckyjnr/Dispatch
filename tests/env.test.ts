import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

test('config rejects a live Stripe key without exposing its value', async () => {
  vi.resetModules();
  // Deliberately fake: no real credential is needed and no Stripe calls are made.
  const key = 'sk_live_not_a_real_key';
  vi.stubEnv('STRIPE_SECRET_KEY', key);
  const error = await import('../src/config/env.js').then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(Error);
  if (!(error instanceof Error))
    throw new Error('Expected config validation to fail');
  expect(error.message).toContain('STRIPE_SECRET_KEY');
  expect(error.message).not.toContain(key);
});

test('config rejects a missing Stripe key', async () => {
  vi.resetModules();
  // An empty environment value cannot be filled in from a local .env file.
  vi.stubEnv('STRIPE_SECRET_KEY', '');
  await expect(import('../src/config/env.js')).rejects.toThrow(
    'STRIPE_SECRET_KEY',
  );
});

test('config accepts a placeholder test key', async () => {
  vi.resetModules();
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_xxx');
  const { config } = await import('../src/config/env.js');
  expect(config.STRIPE_SECRET_KEY).toBe('sk_test_xxx');
});

test('administrator password must have at least twelve characters without printing it', async () => {
  vi.resetModules();
  vi.stubEnv('ADMIN_PASSWORD', 'short-value');
  const error: unknown = await import('../src/config/env.js').catch(
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(Error);
  if (!(error instanceof Error))
    throw new Error('Expected password configuration validation to fail');
  expect(error.message).toContain('ADMIN_PASSWORD');
  expect(error.message).not.toContain('short-value');
});
