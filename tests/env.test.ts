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

test('Slack URL validation reports the field name without revealing the supplied URL', async () => {
  vi.resetModules();
  const url = 'https://example.test/private-slack-secret';
  vi.stubEnv('SLACK_WEBHOOK_URL', url);
  const error: unknown = await import('../src/config/env.js').catch(
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(Error);
  if (!(error instanceof Error))
    throw new Error('Expected invalid Slack configuration');
  expect(error.message).toContain('SLACK_WEBHOOK_URL');
  expect(error.message).not.toContain(url);
});
test('Slack accepts an incoming webhook placeholder', async () => {
  vi.resetModules();
  vi.stubEnv(
    'SLACK_WEBHOOK_URL',
    'https://hooks.slack.com/services/fake/test/not-real',
  );
  const { config } = await import('../src/config/env.js');
  expect(config.SLACK_WEBHOOK_URL).toBeDefined();
});

test('Anthropic selection requires its key, reporting the field name only', async () => {
  vi.resetModules();
  vi.stubEnv('LLM_PROVIDER', 'anthropic');
  vi.stubEnv('ANTHROPIC_API_KEY', '');
  const failure: unknown = await import('../src/config/env.js').catch(
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(Error);
  if (!(failure instanceof Error)) throw new Error('Expected invalid config');
  expect(failure.message).toBe(
    'Invalid or missing environment variables: ANTHROPIC_API_KEY. Check .env.example.',
  );
  expect(failure.message).not.toContain('sk-ant-');
});

test('SendByte requires a key and exposes only the configuration field name', async () => {
  vi.resetModules();
  vi.stubEnv('MAIL_PROVIDER', 'sendbyte');
  vi.stubEnv('SENDBYTE_API_KEY', '');
  await expect(import('../src/config/env.js')).rejects.toThrow(
    'SENDBYTE_API_KEY',
  );
});
test.each([
  ['production', 'sk_test_not_real', false],
  ['development', 'sk_live_not_real', false],
  ['test', 'sk_live_not_real', false],
  ['production', 'sk_live_not_real', true],
  ['development', 'sk_test_not_real', true],
  ['test', 'sk_test_not_real', true],
] as const)('SendByte key mode for %s', async (environment, key, valid) => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', environment);
  vi.stubEnv('MAIL_PROVIDER', 'sendbyte');
  vi.stubEnv('SENDBYTE_API_KEY', key);
  const result: unknown = await import('../src/config/env.js').catch(
    (err: unknown) => err,
  );
  if (valid) expect(result).not.toBeInstanceOf(Error);
  else {
    expect(result).toBeInstanceOf(Error);
    expect((result as Error).message).toContain('SENDBYTE_API_KEY');
    expect((result as Error).message).not.toContain(key);
  }
});
test('an empty demo redirect is disabled', async () => {
  vi.resetModules();
  vi.stubEnv('MAIL_REDIRECT_TO', '');
  const { config } = await import('../src/config/env.js');
  expect(config.MAIL_REDIRECT_TO).toBeUndefined();
});
