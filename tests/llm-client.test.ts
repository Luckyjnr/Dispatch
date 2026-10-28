import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// Keep these mocked-client tests independent of local .env settings.
vi.mock('node:process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:process')>()),
  loadEnvFile: vi.fn(),
}));

const mocks = vi.hoisted(() => ({
  construct: vi.fn<(options: unknown) => void>(),
  complete: vi.fn<
    (...args: unknown[]) => Promise<{
      choices: { message: { content: string | null } }[];
      model: string;
      usage?: { prompt_tokens: number; completion_tokens: number };
    }>
  >(),
}));
vi.mock('openai', () => ({
  default: class {
    constructor(options: unknown) {
      mocks.construct(options);
    }
    chat = { completions: { create: mocks.complete } };
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('LLM_REASONING_EFFORT', undefined);
});
afterEach(() => vi.unstubAllEnvs());

const input = {
  system: 'Extract facts',
  user: '<complaint>Broken</complaint>',
  schemaName: 'facts',
  jsonSchema: {
    type: 'object',
    properties: {},
    required: [],
    additionalProperties: false,
  },
};

test('LLM config is not parsed when importing or constructing the client', async () => {
  vi.stubEnv('LLM_BASE_URL', '');
  vi.stubEnv('LLM_API_KEY', '');
  vi.stubEnv('LLM_MODEL', '');
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  const client = new OpenAiCompatibleClient();
  expect(mocks.construct).not.toHaveBeenCalled();
  await expect(client.completeJson(input)).rejects.toThrow(
    'LLM_BASE_URL, LLM_MODEL, LLM_API_KEY',
  );
  expect(mocks.complete).not.toHaveBeenCalled();
});

test('invalid config reports field names without including values', async () => {
  vi.stubEnv('LLM_BASE_URL', 'invalid-url-with-sensitive-value');
  vi.stubEnv('LLM_API_KEY', '');
  vi.stubEnv('LLM_MODEL', '');
  const { getLlmConfig } = await import('../src/llm/config.js');
  expect(getLlmConfig).toThrow(
    'Invalid or missing LLM environment variables: LLM_BASE_URL, LLM_MODEL, LLM_API_KEY.',
  );
});

test('SDK adapter sends strict schema and returns raw text and usage', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  mocks.complete.mockResolvedValue({
    choices: [{ message: { content: '{raw text}' } }],
    model: 'fake-model-version',
    usage: { prompt_tokens: 12, completion_tokens: 34 },
  });
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  const result = await new OpenAiCompatibleClient().completeJson(input);
  expect(mocks.construct).toHaveBeenCalledWith({
    baseURL: 'https://example.invalid/v1',
    apiKey: 'fake-test-key',
    timeout: 30000,
    maxRetries: 2,
  });
  expect(mocks.complete).toHaveBeenCalledWith({
    model: 'fake-model',
    temperature: 0,
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: input.user },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: input.schemaName,
        strict: true,
        schema: input.jsonSchema,
      },
    },
  });
  expect(result).toMatchObject({
    text: '{raw text}',
    model: 'fake-model-version',
    usage: { inputTokens: 12, outputTokens: 34 },
  });
  expect(result.latencyMs).toBeGreaterThanOrEqual(0);
});

test('missing content and usage are returned as empty text and null usage', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  mocks.complete.mockResolvedValue({
    choices: [{ message: { content: null } }],
    model: 'fake-model',
  });
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  expect(await new OpenAiCompatibleClient().completeJson(input)).toMatchObject({
    text: '',
    usage: null,
  });
});

test('reasoning effort is sent only when configured', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  vi.stubEnv('LLM_REASONING_EFFORT', 'low');
  mocks.complete.mockResolvedValue({
    choices: [{ message: { content: '{}' } }],
    model: 'fake-model',
  });
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  await new OpenAiCompatibleClient().completeJson(input);
  expect(mocks.complete).toHaveBeenCalledWith(
    expect.objectContaining({ reasoning_effort: 'low' }),
  );
});
