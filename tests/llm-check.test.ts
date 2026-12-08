import { expect, test, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import type { LlmClient } from '../src/llm/provider.js';
import { checkLlm } from '../src/llm/check.js';
const facts = {
  orderNumber: 'DSP-9001',
  intent: 'refund',
  refundScope: 'specific_amount',
  issue: 'damaged',
  amountRequestedCents: 2000,
  mood: 'calm',
  language: 'english',
  suspicious: false,
  summary: 'A plate arrived cracked.',
};
function fake() {
  return {
    completeJson: vi
      .fn<LlmClient['completeJson']>()
      .mockResolvedValue({
        json: facts,
        text: JSON.stringify(facts),
        model: 'fake',
        usage: { inputTokens: 10, outputTokens: 5 },
        costMicroUsd: 4,
        latencyMs: 1,
      }),
    chatWithTools: vi
      .fn<LlmClient['chatWithTools']>()
      .mockResolvedValue({
        message: {
          role: 'assistant',
          content: null,
          refusal: null,
          tool_calls: [
            {
              id: 'call_fake',
              type: 'function',
              function: {
                name: 'lookup_order',
                arguments: '{"orderNumber":"DSP-9001"}',
              },
            },
          ],
        },
        model: 'fake',
        usage: { inputTokens: 20, outputTokens: 5 },
        costMicroUsd: 5,
        latencyMs: 1,
      }),
  };
}
test('live check makes one call of each kind and reports only allowed diagnostics', async () => {
  const client = fake();
  const reports = await checkLlm(client);
  expect(client.completeJson).toHaveBeenCalledTimes(1);
  expect(client.chatWithTools).toHaveBeenCalledTimes(1);
  expect(reports).toEqual([
    {
      check: 'extraction',
      ok: true,
      status: 200,
      error: null,
      tokens: { input: 10, output: 5 },
      costMicroUsd: 4,
    },
    {
      check: 'tool',
      ok: true,
      status: 200,
      error: null,
      tokens: { input: 20, output: 5 },
      costMicroUsd: 5,
    },
  ]);
  expect(JSON.stringify(reports)).not.toContain('A plate');
});
test('invalid extraction is not retried and the tool check still runs', async () => {
  const client = fake();
  client.completeJson.mockResolvedValue({
    json: { ...facts, issue: 'invalid' },
    text: '{}',
    model: 'fake',
    usage: { inputTokens: 10, outputTokens: 5 },
    costMicroUsd: 4,
    latencyMs: 1,
  });
  const reports = await checkLlm(client);
  expect(reports[0]).toMatchObject({
    ok: false,
    status: 200,
    error: 'Structured output did not match the complaint facts schema.',
    costMicroUsd: 4,
  });
  expect(reports[1]?.ok).toBe(true);
  expect(client.completeJson).toHaveBeenCalledTimes(1);
  expect(client.chatWithTools).toHaveBeenCalledTimes(1);
});
test('400 check errors expose a bounded diagnostic without keys or the request', async () => {
  const client = fake();
  client.completeJson.mockRejectedValue(
    new Anthropic.APIError(
      400,
      {
        type: 'invalid_request_error',
        message: 'Unsupported minimum. sk-ant-not-a-real-key',
      },
      undefined,
      new Headers(),
    ),
  );
  const reports = await checkLlm(client);
  expect(reports[0]).toMatchObject({
    ok: false,
    status: 400,
    error: 'Unsupported minimum. [Redacted]',
    tokens: null,
    costMicroUsd: null,
  });
  expect(client.completeJson).toHaveBeenCalledTimes(1);
});
