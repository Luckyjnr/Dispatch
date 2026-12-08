import { beforeEach, expect, test, vi } from 'vitest';

const state = vi.hoisted(
  (): {
    production: boolean;
    seeded: boolean;
    driverError: boolean;
    output: string[];
    saved: unknown;
  } => ({
    production: false,
    seeded: false,
    driverError: false,
    output: [] as string[],
    saved: null,
  }),
);

vi.mock('../src/config/env.js', () => ({
  config: {
    DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1:5432/dispatch',
    EVAL_DATABASE_URL:
      'postgresql://fixture:fixture@127.0.0.1:5432/dispatch_eval',
    get NODE_ENV() {
      return state.production ? 'production' : 'test';
    },
  },
}));
vi.mock('drizzle-orm/node-postgres/migrator', () => ({
  migrate: () => Promise.resolve(),
}));
vi.mock('../src/db/seed.js', () => ({
  seedDatabase: vi.fn(() => {
    state.seeded = true;
    return Promise.resolve();
  }),
}));
vi.mock('../src/db/client.js', () => ({
  closeDb: vi.fn(() => Promise.resolve()),
  db: {
    select: () => ({
      from: () => ({
        where: () => {
          expect(state.seeded).toBe(true);
          if (state.driverError)
            throw new Error('private driver query and parameters');
          return Promise.resolve([
            { id: '30000000-0000-4000-8000-000000000001', body: 'fixture' },
          ]);
        },
      }),
    }),
  },
}));
vi.mock('../src/llm/ledger.js', () => ({
  withLlmContext: <T>(_context: unknown, call: () => T) => call(),
  llmCallTotals: () =>
    Promise.resolve({ input: 0, output: 0, costMicroUsd: 0 }),
}));
vi.mock('../src/llm/config.js', () => ({
  getLlmConfig: () => ({
    LLM_MODEL: 'fake',
    LLM_API_KEY: 'fake-key',
    LLM_BASE_URL: 'https://example.invalid/v1',
  }),
}));
vi.mock('../src/llm/factory.js', () => ({
  providerSettings: ({
    provider = 'groq',
    model = 'fake',
  }: { provider?: string; model?: string } = {}) => ({
    provider,
    model,
    reasoningEffort: 'default',
    temperatureSet: provider === 'groq',
    temperature: provider === 'groq' ? 0 : null,
  }),
  createLlmClient: () => ({ fake: true }),
}));
vi.mock('../src/llm/cost.js', () => ({ costMicroUsd: () => 0 }));
vi.mock('../src/llm/budget.js', () => ({
  LlmBudgetError: class extends Error {},
}));
vi.mock('../src/agent/extract.js', () => ({
  extractComplaint: vi.fn(() =>
    Promise.resolve({
      ok: false,
      reason: 'llm_error',
      attempts: 2,
      detail: {},
    }),
  ),
}));
vi.mock('node:fs/promises', () => ({
  readFile: () =>
    Promise.resolve(
      JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 20 }, (_, index) => [
            String(index + 1),
            {
              orderNumber: null,
              intent: 'unclear',
              refundScope: 'none',
              issue: 'other',
              amountRequestedCents: null,
              mood: 'calm',
              language: 'english',
              suspicious: false,
              note: 'fixture',
            },
          ]),
        ),
      ),
    ),
  mkdir: () => Promise.resolve(),
  writeFile: (_path: unknown, text: string) => {
    state.saved = JSON.parse(text) as unknown;
    return Promise.resolve();
  },
}));

beforeEach(() => {
  vi.resetModules();
  state.production = false;
  state.seeded = false;
  state.driverError = false;
  state.output = [];
  state.saved = null;
});

async function run(extra: string[] = []) {
  const args = process.argv;
  const exitCode = process.exitCode;
  const log = vi
    .spyOn(console, 'log')
    .mockImplementation((...parts: unknown[]) => {
      state.output.push(JSON.stringify(parts));
    });
  process.argv = ['node', 'eval-extract', '--limit', '1', ...extra];
  try {
    await import('../src/scripts/eval-extract.js');
  } finally {
    process.argv = args;
    process.exitCode = exitCode;
    log.mockRestore();
  }
}

test('extraction eval seeds before looking up complaints', async () => {
  await run();
  expect(state.seeded).toBe(true);
  expect(state.output.join('\n')).toContain(
    'Extraction runs fully correct: 0/1',
  );
});

test('production refuses the extraction eval before seeding', async () => {
  state.production = true;
  await run();
  expect(state.seeded).toBe(false);
  expect(state.output.join('\n')).toContain(
    'Refusing to run the extraction eval in production.',
  );
});

test('driver errors remain hidden', async () => {
  state.driverError = true;
  await run();
  expect(state.output.join('\n')).toContain(
    'Extraction eval could not complete.',
  );
  expect(state.output.join('\n')).not.toContain('private driver');
});

test.each(['groq', 'anthropic'])(
  'eval results record whether %s temperature was set',
  async (provider) => {
    await run(['--provider', provider, '--model', 'fixture-model']);
    expect(state.saved).toMatchObject({
      config: {
        provider,
        model: 'fixture-model',
        temperatureSet: provider === 'groq',
        temperature: provider === 'groq' ? 0 : null,
      },
      summary: {
        provider,
        model: 'fixture-model',
        temperatureSet: provider === 'groq',
        temperature: provider === 'groq' ? 0 : null,
        totalCostMicroUsd: 0,
      },
    });
  },
);
