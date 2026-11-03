import { beforeEach, expect, test, vi } from 'vitest';

const state = vi.hoisted(() => ({
  production: false,
  seeded: false,
  driverError: false,
  output: [] as string[],
}));

vi.mock('../src/config/env.js', () => ({
  config: {
    get NODE_ENV() {
      return state.production ? 'production' : 'test';
    },
  },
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
vi.mock('../src/llm/config.js', () => ({
  getLlmConfig: () => ({
    LLM_MODEL: 'fake',
    LLM_API_KEY: 'fake-key',
    LLM_BASE_URL: 'https://example.invalid/v1',
  }),
}));
vi.mock('../src/llm/client.js', () => ({
  OpenAiCompatibleClient: class {
    readonly fake = true;
  },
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
  writeFile: () => Promise.resolve(),
}));

beforeEach(() => {
  vi.resetModules();
  state.production = false;
  state.seeded = false;
  state.driverError = false;
  state.output = [];
});

async function run() {
  const args = process.argv;
  const exitCode = process.exitCode;
  const log = vi
    .spyOn(console, 'log')
    .mockImplementation((...parts: unknown[]) => {
      state.output.push(JSON.stringify(parts));
    });
  process.argv = ['node', 'eval-extract', '--limit', '1'];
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
