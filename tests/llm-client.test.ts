import OpenAI from 'openai';
import { setTimeout as delay } from 'node:timers/promises';
import type { AssistantMessage } from '../src/llm/client.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('../src/llm/budget.js', () => ({
  assertDailyBudget: vi.fn(() => Promise.resolve()),
}));
vi.mock('../src/llm/ledger.js', () => ({
  recordLlmCall: vi.fn(
    (input: {
      requestedModel: string;
      usage: { inputTokens: number; outputTokens: number } | null;
    }) =>
      Promise.resolve({
        model: input.requestedModel,
        usage: input.usage,
        costMicroUsd: 0,
      }),
  ),
}));
// Keep these mocked-client tests independent of local .env settings.
vi.mock('node:process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:process')>()),
  loadEnvFile: vi.fn(),
}));

vi.mock('node:timers/promises', () => ({
  setTimeout: vi.fn(() => Promise.resolve()),
}));

const mocks = vi.hoisted(() => ({
  construct: vi.fn<(options: unknown) => void>(),
  complete: vi.fn<
    (...args: unknown[]) => Promise<{
      choices: {
        message: Partial<AssistantMessage> & { content: string | null };
      }[];
      model: string;
      usage?: { prompt_tokens: number; completion_tokens: number };
    }>
  >(),
}));
vi.mock('openai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('openai')>();
  return {
    ...actual,
    default: class {
      static APIError = actual.APIError;
      constructor(options: unknown) {
        mocks.construct(options);
      }
      chat = { completions: { create: mocks.complete } };
    },
  };
});

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('LLM_REASONING_EFFORT', undefined);
  vi.stubEnv('LLM_MAX_RETRY_WAIT_SECONDS', undefined);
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
  expect(mocks.construct.mock.calls[0]?.[0]).toMatchObject({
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
    model: 'fake-model',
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

test.each([undefined, 'high'] as const)(
  'chatWithTools uses auto serial calls with effort %s',
  async (effort) => {
    vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
    vi.stubEnv('LLM_API_KEY', 'fake-test-key');
    vi.stubEnv('LLM_MODEL', 'fake-model');
    vi.stubEnv('LLM_REASONING_EFFORT', effort);
    const message: AssistantMessage = {
      role: 'assistant',
      content: null,
      refusal: null,
      tool_calls: [
        {
          id: 'call_test',
          type: 'function',
          function: { name: 'lookup_order', arguments: '{}' },
        },
      ],
    };
    mocks.complete.mockResolvedValue({
      choices: [{ message }],
      model: 'fake-model',
      usage: { prompt_tokens: 3, completion_tokens: 4 },
    });
    const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
    const messages = [{ role: 'user' as const, content: 'Help with my order' }];
    const result = await new OpenAiCompatibleClient().chatWithTools({
      messages,
      tools: [],
    });
    expect(result).toMatchObject({
      message,
      model: 'fake-model',
      usage: { inputTokens: 3, outputTokens: 4 },
    });
    expect(mocks.complete).toHaveBeenCalledWith({
      model: 'fake-model',
      temperature: 0,
      messages,
      tools: [],
      tool_choice: 'auto',
      parallel_tool_calls: false,
      ...(effort ? { reasoning_effort: effort } : {}),
    });
  },
);

test.each(['0', '2', '60'])(
  '429 retry-after %s seconds waits and retries exactly once',
  async (header) => {
    vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
    vi.stubEnv('LLM_API_KEY', 'fake-test-key');
    vi.stubEnv('LLM_MODEL', 'fake-model');
    const failure = new OpenAI.APIError(
      429,
      {},
      'Unsafe message',
      new Headers({ 'retry-after': header }),
    );
    mocks.complete.mockRejectedValueOnce(failure).mockResolvedValueOnce({
      choices: [{ message: { content: '{}' } }],
      model: 'fake-model',
    });
    const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
    await new OpenAiCompatibleClient().completeJson(input);
    expect(delay).toHaveBeenCalledWith(Number(header) * 1000);
    expect(mocks.complete).toHaveBeenCalledTimes(2);
  },
);

test.each(['61'])(
  'retry-after above the configured maximum is not retried',
  async (header) => {
    vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
    vi.stubEnv('LLM_API_KEY', 'fake-test-key');
    vi.stubEnv('LLM_MODEL', 'fake-model');
    const failure = new OpenAI.APIError(
      429,
      {},
      'Unsafe message',
      new Headers({ 'retry-after': header }),
    );
    mocks.complete.mockRejectedValueOnce(failure);
    const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
    await expect(new OpenAiCompatibleClient().completeJson(input)).rejects.toBe(
      failure,
    );
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(delay).not.toHaveBeenCalled();
  },
);

test('a second 429 is rethrown without another wait', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  const failure = new OpenAI.APIError(
    429,
    {},
    'Unsafe message',
    new Headers({ 'retry-after': '1' }),
  );
  mocks.complete.mockRejectedValue(failure);
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  await expect(new OpenAiCompatibleClient().completeJson(input)).rejects.toBe(
    failure,
  );
  expect(mocks.complete).toHaveBeenCalledTimes(2);
  expect(delay).toHaveBeenCalledTimes(1);
});

test('custom transport prevents hidden SDK 429 retries while preserving other responses', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  mocks.complete.mockResolvedValue({
    choices: [{ message: { content: '{}' } }],
    model: 'fake-model',
  });
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  await new OpenAiCompatibleClient().completeJson(input);
  const options = mocks.construct.mock.calls[0]?.[0];
  if (
    typeof options !== 'object' ||
    options === null ||
    !('fetch' in options) ||
    typeof options.fetch !== 'function'
  )
    throw new Error('Expected a custom transport');
  const transport = options.fetch as typeof fetch;
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);
  try {
    fetchMock.mockResolvedValueOnce(
      new Response('{"error":"rate limit"}', {
        status: 429,
        headers: { 'retry-after': '2' },
      }),
    );
    const response = await transport('https://example.invalid/v1');
    expect(response.status).toBe(429);
    expect(response.headers.get('x-should-retry')).toBe('false');
    expect(response.headers.get('retry-after')).toBe('2');
    const serverError = new Response('server failure', { status: 503 });
    fetchMock.mockResolvedValueOnce(serverError);
    expect(await transport('https://example.invalid/v1')).toBe(serverError);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each([undefined, '', '-1', 'not-seconds'])(
  'missing or unusable retry-after %s waits 20 seconds once',
  async (header) => {
    vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
    vi.stubEnv('LLM_API_KEY', 'fake-test-key');
    vi.stubEnv('LLM_MODEL', 'fake-model');
    const headers = new Headers();
    if (header !== undefined) headers.set('retry-after', header);
    const failure = new OpenAI.APIError(429, {}, 'Unsafe message', headers);
    mocks.complete.mockRejectedValueOnce(failure).mockResolvedValueOnce({
      choices: [{ message: { content: '{}' } }],
      model: 'fake-model',
    });
    const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
    await new OpenAiCompatibleClient().completeJson(input);
    expect(delay).toHaveBeenCalledWith(20000);
    expect(mocks.complete).toHaveBeenCalledTimes(2);
  },
);

test('maximum retry wait can be increased by configuration', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  vi.stubEnv('LLM_MAX_RETRY_WAIT_SECONDS', '90');
  mocks.complete
    .mockRejectedValueOnce(
      new OpenAI.APIError(
        429,
        {},
        'Unsafe message',
        new Headers({ 'retry-after': '75' }),
      ),
    )
    .mockResolvedValueOnce({
      choices: [{ message: { content: '{}' } }],
      model: 'fake-model',
    });
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  await new OpenAiCompatibleClient().completeJson(input);
  expect(delay).toHaveBeenCalledWith(75000);
});

test('completeJson model override is local to the request', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'configured-model');
  mocks.complete.mockResolvedValue({
    choices: [{ message: { content: '{}' } }],
    model: 'returned-model',
  });
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  const client = new OpenAiCompatibleClient();
  await client.completeJson({ ...input, model: 'override-model' });
  await client.completeJson(input);
  expect(mocks.complete.mock.calls[0]?.[0]).toMatchObject({
    model: 'override-model',
  });
  expect(mocks.complete.mock.calls[1]?.[0]).toMatchObject({
    model: 'configured-model',
  });
  expect(process.env.LLM_MODEL).toBe('configured-model');
});

test('builder can own 429 retries without multiplying the client retry budget', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  const failure = new OpenAI.APIError(
    429,
    {},
    'Unsafe message',
    new Headers({ 'retry-after': '1' }),
  );
  mocks.complete.mockRejectedValueOnce(failure);
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  await expect(
    new OpenAiCompatibleClient({ retryRateLimits: false }).completeJson(input),
  ).rejects.toBe(failure);
  expect(delay).not.toHaveBeenCalled();
  expect(mocks.complete).toHaveBeenCalledTimes(1);
});

test('a budget failure wrapped by the SDK keeps its code and is not rate-limit retried', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  const actual = await vi.importActual<typeof import('openai')>('openai');
  const { LlmBudgetError } = await import('../src/llm/provider.js');
  const budget = new LlmBudgetError();
  mocks.complete.mockRejectedValueOnce(
    new actual.APIConnectionError({ cause: budget }),
  );
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  await expect(new OpenAiCompatibleClient().completeJson(input)).rejects.toBe(
    budget,
  );
  expect(mocks.complete).toHaveBeenCalledTimes(1);
  expect(delay).not.toHaveBeenCalled();
});

test('single-attempt checks disable SDK and rate-limit retries', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'fake-model');
  const failure = new OpenAI.APIError(
    429,
    {},
    'Rate limited',
    new Headers({ 'retry-after': '1' }),
  );
  mocks.complete.mockRejectedValueOnce(failure);
  const { OpenAiCompatibleClient } = await import('../src/llm/client.js');
  await expect(
    new OpenAiCompatibleClient({ singleAttempt: true }).completeJson(input),
  ).rejects.toBe(failure);
  expect(mocks.construct.mock.calls[0]?.[0]).toMatchObject({
    maxRetries: 0,
    logLevel: 'off',
  });
  expect(mocks.complete).toHaveBeenCalledTimes(1);
  expect(delay).not.toHaveBeenCalled();
});
