import { afterEach, expect, test, vi } from 'vitest';

// Vitest already loaded the base environment. Do not restore local values
// over a test's deliberately missing or invalid configuration.
vi.mock('node:process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:process')>()),
  loadEnvFile: vi.fn(),
}));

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
  vi.stubEnv('MAIL_FROM', 'Dispatch <refunds@example.test>');
  vi.stubEnv('DEMO_MODE', 'false');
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

test.each([
  'refunds@dispatch.local',
  'Dispatch Refunds <refunds@dispatch.local>',
  'Dispatch <refunds@DISPATCH.LOCAL>',
])(
  'production SendByte rejects local sender %s with a fixed safe message',
  async (from) => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MAIL_PROVIDER', 'sendbyte');
    vi.stubEnv('SENDBYTE_API_KEY', 'sk_live_not_real');
    vi.stubEnv('MAIL_FROM', from);
    await expect(import('../src/config/env.js')).rejects.toThrow(
      'MAIL_FROM must use your verified SendByte domain in production.',
    );
  },
);
test.each([
  ['production', 'smtp', 'Dispatch <refunds@dispatch.local>'],
  ['development', 'sendbyte', 'Dispatch <refunds@dispatch.local>'],
  ['production', 'sendbyte', 'Dispatch <refunds@example.test>'],
] as const)(
  'local sender restriction is scoped to production SendByte',
  async (environment, provider, from) => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', environment);
    vi.stubEnv('MAIL_PROVIDER', provider);
    vi.stubEnv(
      'SENDBYTE_API_KEY',
      environment === 'production' ? 'sk_live_not_real' : 'sk_test_not_real',
    );
    vi.stubEnv('MAIL_FROM', from);
    vi.stubEnv('DEMO_MODE', 'false');
    await expect(import('../src/config/env.js')).resolves.toHaveProperty(
      'config.MAIL_FROM',
      from,
    );
  },
);
test.each(['', undefined])(
  'production demo requires a redirect',
  async (redirect) => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MAIL_PROVIDER', 'smtp');
    vi.stubEnv('SENDBYTE_API_KEY', undefined);
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('MAIL_REDIRECT_TO', redirect);
    await expect(import('../src/config/env.js')).rejects.toThrow(
      'MAIL_REDIRECT_TO is required when DEMO_MODE is true in production.',
    );
  },
);
test.each([
  ['production', 'true', 'demo@example.test', true],
  ['production', 'false', '', false],
  ['development', 'true', '', true],
  ['test', undefined, '', false],
  ['test', 'false', '', false],
] as const)(
  'demo mode parses booleans and permits safe configuration',
  async (environment, mode, redirect, expected) => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', environment);
    vi.stubEnv('MAIL_PROVIDER', 'smtp');
    vi.stubEnv('SENDBYTE_API_KEY', undefined);
    vi.stubEnv('DEMO_MODE', mode);
    vi.stubEnv('MAIL_REDIRECT_TO', redirect);
    const { config } = await import('../src/config/env.js');
    expect(config.DEMO_MODE).toBe(expected);
  },
);

test('production capture requires demo mode, while normal send is unchanged', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('MAIL_PROVIDER', 'smtp');
  vi.stubEnv('SENDBYTE_API_KEY', undefined);
  vi.stubEnv('EMAIL_DELIVERY', 'capture');
  vi.stubEnv('DEMO_MODE', 'false');
  await expect(import('../src/config/env.js')).rejects.toThrow(
    'EMAIL_DELIVERY=capture requires DEMO_MODE=true in production.',
  );
  vi.resetModules();
  vi.stubEnv('DEMO_MODE', 'true');
  vi.stubEnv('MAIL_REDIRECT_TO', 'demo@example.test');
  await expect(import('../src/config/env.js')).resolves.toHaveProperty(
    'config.EMAIL_DELIVERY',
    'capture',
  );
});
test.each(['', 'support@example.test'])(
  'Reply-To is optional and accepts an email address',
  async (address) => {
    vi.stubEnv('MAIL_REPLY_TO', address);
    const { config } = await import('../src/config/env.js');
    expect(config.MAIL_REPLY_TO).toBe(address || undefined);
  },
);
test('invalid Reply-To reports only the field name', async () => {
  vi.stubEnv('MAIL_REPLY_TO', 'not an address');
  await expect(import('../src/config/env.js')).rejects.toThrow('MAIL_REPLY_TO');
});
