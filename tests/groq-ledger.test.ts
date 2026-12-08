import type { ChatCompletion } from 'openai/resources/chat/completions';
import { afterEach, expect, test, vi } from 'vitest';
import { GroqClient } from '../src/llm/groq.js';
import { llmCalls } from '../src/db/schema.js';
import { testDb } from './db-helper.js';
const mocked = vi.hoisted(() => ({
  create: vi.fn<() => Promise<ChatCompletion>>(),
}));
vi.mock('openai', async (original) => {
  const actual = await original<typeof import('openai')>();
  return {
    ...actual,
    default: class {
      static APIError = actual.APIError;
      chat = { completions: { create: mocked.create } };
    },
  };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
test('Groq records invalid JSON before the caller validates it', async () => {
  vi.stubEnv('LLM_BASE_URL', 'https://example.invalid/v1');
  vi.stubEnv('LLM_API_KEY', 'fake-test-key');
  vi.stubEnv('LLM_MODEL', 'requested-groq-model');
  mocked.create.mockResolvedValue({
    model: 'returned-groq-model',
    choices: [{ message: { content: 'not JSON' } }],
    usage: { prompt_tokens: 11, completion_tokens: 7 },
  } as ChatCompletion);
  const response = await new GroqClient().completeJson({
    system: 'Facts',
    user: 'Damaged',
    schemaName: 'facts',
    jsonSchema: { type: 'object' },
  });
  expect(response.json).toBeUndefined();
  expect(await testDb.select().from(llmCalls)).toMatchObject([
    {
      provider: 'groq',
      model: 'requested-groq-model',
      inputTokens: 11,
      outputTokens: 7,
      costMicroUsd: 0,
      purpose: 'extract',
      agentRunId: null,
    },
  ]);
});
