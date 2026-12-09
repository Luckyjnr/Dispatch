import Anthropic from '@anthropic-ai/sdk';
import type {
  Message,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/messages';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import {
  AnthropicClient,
  anthropicMessage,
  anthropicConversation,
} from '../src/llm/anthropic.js';
import { config } from '../src/config/env.js';
import { costMicroUsd } from '../src/llm/cost.js';
import { withLlmContext, llmCallTotals } from '../src/llm/ledger.js';
import { logger } from '../src/lib/logger.js';
import { modelSpendToday } from '../src/llm/budget.js';
import { runAgent } from '../src/agent/run-agent.js';
import {
  agentRuns,
  llmCalls,
  complaints,
  customers,
  orders,
  refunds,
  auditLog,
} from '../src/db/schema.js';
import { testDb } from './db-helper.js';
import { FakeLlm } from './fakes/fake-llm.js';
import { providerOptions } from '../src/evals/provider-options.js';

const facts = {
  orderNumber: 'DSP-7001',
  intent: 'refund',
  refundScope: 'full',
  issue: 'damaged',
  amountRequestedCents: null,
  mood: 'calm',
  language: 'english',
  suspicious: false,
  summary: 'The item arrived damaged.',
};
function response(content: Message['content']): Message {
  return {
    id: 'msg_fake',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 200, output_tokens: 100 },
  } as Message;
}
function tool(name: string, input: unknown): Message {
  return response([
    {
      type: 'tool_use',
      caller: { type: 'direct' },
      id: randomUUID(),
      name,
      input,
    },
  ]);
}
async function fixture(orderNumber = 'DSP-7001') {
  const customerId = randomUUID(),
    complaintId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.test` });
  await testDb.insert(orders).values({
    customerId,
    orderNumber,
    amountTotal: 10000,
    stripePaymentIntentId: `pi_fake_${customerId}`,
  });
  await testDb.insert(complaints).values({
    id: complaintId,
    customerId,
    body: `${orderNumber} arrived damaged. Please refund my money.`,
  });
  return complaintId;
}
afterEach(() => vi.unstubAllEnvs());
test('native tool_use becomes the existing tool-call shape and tool results round trip', () => {
  const message = anthropicMessage(
    tool('lookup_order', { orderNumber: 'DSP-7001' }),
  );
  expect(message.tool_calls?.[0]).toMatchObject({
    type: 'function',
    function: { name: 'lookup_order', arguments: '{"orderNumber":"DSP-7001"}' },
  });
  const id = message.tool_calls?.[0]?.id;
  if (!id) throw new Error('Expected a tool call');
  const converted = anthropicConversation([
    { role: 'system', content: 'Be careful.' },
    message,
    { role: 'tool', tool_call_id: id, content: '{"ok":true}' },
  ]);
  expect(converted.system).toBe('Be careful.');
  expect(converted.messages).toMatchObject([
    {
      role: 'assistant',
      content: [
        {
          type: 'tool_use',
          name: 'lookup_order',
          input: { orderNumber: 'DSP-7001' },
        },
      ],
    },
    {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: id, content: '{"ok":true}' },
      ],
    },
  ]);
});
test('forced structured output is parsed but invalid facts still fail Zod and escalate', async () => {
  const id = await fixture();
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValue(
      tool('complaint_facts', { ...facts, issue: 'not_an_issue' }),
    );
  const result = await runAgent(id, new AnthropicClient({ transport }));
  expect(result.outcome).toBe('escalated');
  expect(await testDb.select().from(refunds)).toHaveLength(0);
  expect(transport).toHaveBeenCalledTimes(2);
  expect(transport.mock.calls[0]?.[0]).not.toHaveProperty('temperature');
  expect(transport.mock.calls[0]?.[0]).toMatchObject({
    thinking: { type: 'disabled' },
    max_tokens: 1024,
    tool_choice: { type: 'tool', name: 'complaint_facts' },
  });
  const [run] = await testDb
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.id, result.runId));
  expect(run).toMatchObject({
    provider: 'anthropic',
    costMicroUsd: 140,
    inputTokens: 400,
    outputTokens: 200,
    error: 'Extraction failed: invalid_output.',
  });
});
test('prices use integer micro-USD, rounding upward, and unknown paid models fail closed', () => {
  expect(
    costMicroUsd('anthropic', 'claude-haiku-5-5', {
      inputTokens: 1000,
      outputTokens: 1000,
    }),
  ).toBe(600);
  expect(
    costMicroUsd('anthropic', 'claude-sonnet-5-5', {
      inputTokens: 1000,
      outputTokens: 1000,
    }),
  ).toBe(12000);
  expect(
    costMicroUsd('anthropic', 'claude-haiku-5-5', {
      inputTokens: 1,
      outputTokens: 0,
    }),
  ).toBe(1);
  expect(
    costMicroUsd('groq', 'any-groq-model', {
      inputTokens: 10000,
      outputTokens: 10000,
    }),
  ).toBe(0);
  expect(() => costMicroUsd('anthropic', 'unpriced-model', null)).toThrow(
    'no configured price',
  );
});
test('budget reached makes no model calls and escalates with its code', async () => {
  const id = await fixture();
  await spend(config.LLM_DAILY_BUDGET_CENTS * 10000);
  const fake = new FakeLlm([JSON.stringify(facts)]);
  const result = await runAgent(id, fake);
  expect(result.outcome).toBe('escalated');
  expect(fake.calls).toHaveLength(0);
  expect(fake.chatCalls).toHaveLength(0);
  expect(
    (
      await testDb
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.id, result.runId))
    )[0]?.error,
  ).toBe('LLM_BUDGET_REACHED');
  expect(await testDb.select().from(auditLog)).toHaveLength(1);
});
test('same scripted actions produce the same refund decision with either provider', async () => {
  const requestedFacts = {
    ...facts,
    refundScope: 'specific_amount',
    amountRequestedCents: 1000,
  };
  const requests = ['lookup_order', 'request_refund'] as const;
  const args = [
    { orderNumber: 'DSP-7001' },
    { orderNumber: 'DSP-7001', amountCents: 1000, reason: 'Damaged' },
  ];
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValueOnce(tool('complaint_facts', requestedFacts))
    .mockResolvedValueOnce(tool(requests[0], args[0]))
    .mockResolvedValueOnce(tool(requests[1], args[1]))
    .mockResolvedValueOnce(
      response([
        { type: 'text', citations: null, text: 'Your refund was approved.' },
      ]),
    );
  const a = await runAgent(await fixture(), new AnthropicClient({ transport }));
  const otherFacts = { ...requestedFacts, orderNumber: 'DSP-7002' };
  const fake = new FakeLlm(
    [JSON.stringify(otherFacts)],
    [
      anthropicMessage(tool('lookup_order', { orderNumber: 'DSP-7002' })),
      anthropicMessage(
        tool('request_refund', {
          orderNumber: 'DSP-7002',
          amountCents: 1000,
          reason: 'Damaged',
        }),
      ),
      {
        role: 'assistant',
        content: 'Your refund was approved.',
        refusal: null,
      },
    ],
  );
  const b = await runAgent(await fixture('DSP-7002'), fake);
  expect(a.outcome).toBe('refund_requested');
  expect(b.outcome).toBe(a.outcome);
  const rows = await testDb.select().from(refunds);
  expect(rows).toHaveLength(2);
  expect(
    rows.every((row) => row.amount === 1000 && row.status === 'approved'),
  ).toBe(true);
});
test.each([429, 529])(
  'Anthropic %i respects retry-after, makes at most three attempts, and checks each attempt',
  async (status) => {
    const failure = new Anthropic.APIError(
      status,
      {},
      'Private provider message',
      new Headers({ 'retry-after': '2' }),
    );
    const transport = vi
      .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
      .mockRejectedValue(failure);
    const wait = vi
      .fn<(ms: number) => Promise<void>>()
      .mockResolvedValue(undefined);
    const beforeCall = vi
      .fn<() => Promise<void>>()
      .mockResolvedValue(undefined);
    await expect(
      new AnthropicClient({ transport, wait, beforeCall }).chatWithTools({
        messages: [{ role: 'user', content: 'Hello' }],
        tools: [],
      }),
    ).rejects.toBe(failure);
    expect(transport).toHaveBeenCalledTimes(3);
    expect(beforeCall).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls).toEqual([[2000], [2000]]);
  },
);
test('today spend uses the ledger rather than agent run totals', async () => {
  const id = await fixture();
  await testDb
    .insert(agentRuns)
    .values({ complaintId: id, costMicroUsd: 999999 });
  await spend(10);
  await spend(999, new Date('2000-01-01'));
  expect(await modelSpendToday()).toBe(10);
});
test('eval overrides validate provider and model without changing environment', () => {
  expect(
    providerOptions([
      '--provider',
      'anthropic',
      '--model',
      'claude-haiku-5-5',
      '--limit',
      '2',
    ]),
  ).toEqual({
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    remaining: ['--limit', '2'],
  });
  expect(() => providerOptions(['--provider', 'unknown'])).toThrow(
    '--provider must',
  );
});

test('standalone extraction records every response and reaches the same daily budget gate', async () => {
  const { meterExtractionClient } =
    await import('../src/llm/meter-extraction.js');
  const id = await fixture();
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValue(tool('facts', facts));
  const client = meterExtractionClient(id, new AnthropicClient({ transport }));
  const input = {
    system: 'Extract facts.',
    user: 'Damaged.',
    schemaName: 'facts',
    jsonSchema: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
  };
  await client.completeJson(input);
  await client.completeJson(input);
  const rows = await testDb.select().from(llmCalls);
  expect(rows).toHaveLength(2);
  expect(
    rows.every(
      (row) =>
        row.provider === 'anthropic' &&
        row.costMicroUsd === 70 &&
        row.inputTokens === 200 &&
        row.outputTokens === 100,
    ),
  ).toBe(true);
  expect(await testDb.select().from(agentRuns)).toHaveLength(0);
  await testDb
    .update(llmCalls)
    .set({ costMicroUsd: config.LLM_DAILY_BUDGET_CENTS * 10000 });
  await expect(client.completeJson(input)).rejects.toMatchObject({
    code: 'LLM_BUDGET_REACHED',
  });
  expect(transport).toHaveBeenCalledTimes(2);
});

test('spend from extraction is visible before the next chat call in the same run', async () => {
  const id = await fixture();
  await spend(config.LLM_DAILY_BUDGET_CENTS * 10000 - 70);
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValue(tool('complaint_facts', facts));
  const result = await runAgent(id, new AnthropicClient({ transport }));
  expect(result.outcome).toBe('escalated');
  expect(transport).toHaveBeenCalledTimes(1);
  expect(
    (
      await testDb
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.id, result.runId))
    )[0],
  ).toMatchObject({ error: 'LLM_BUDGET_REACHED', costMicroUsd: 70 });
  expect(await testDb.select().from(refunds)).toHaveLength(0);
});

async function spend(amount: number, createdAt = new Date()) {
  await testDb.insert(llmCalls).values({
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    purpose: 'eval',
    inputTokens: 0,
    outputTokens: 0,
    costMicroUsd: amount,
    createdAt,
  });
}
test('a different response model is logged once and priced by the requested model', async () => {
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValue({
      ...response([{ type: 'text', text: 'Hello', citations: null }]),
      model: 'unrecognised-returned-model',
    });
  const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  try {
    const result = await new AnthropicClient({
      model: 'claude-sonnet-5-5',
      transport,
    }).chatWithTools({
      messages: [{ role: 'user', content: 'Hello' }],
      tools: [],
    });
    expect(result).toMatchObject({
      model: 'claude-sonnet-5-5',
      costMicroUsd: 1400,
    });
    expect(info).toHaveBeenCalledExactlyOnceWith({
      requestedModel: 'claude-sonnet-5-5',
      responseModel: 'unrecognised-returned-model',
    });
    expect(await testDb.select().from(llmCalls)).toMatchObject([
      {
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        costMicroUsd: 1400,
        agentRunId: null,
      },
    ]);
  } finally {
    info.mockRestore();
  }
});
test('an eval call without an agent run is recorded, scoped and budgeted', async () => {
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValue(tool('facts', facts));
  const callIds: string[] = [];
  const client = new AnthropicClient({ transport });
  await withLlmContext({ purpose: 'eval', callIds }, () =>
    client.completeJson({
      system: 'Facts',
      user: 'Damaged',
      schemaName: 'facts',
      jsonSchema: { type: 'object' },
    }),
  );
  expect(await testDb.select().from(agentRuns)).toHaveLength(0);
  expect(await testDb.select().from(llmCalls)).toMatchObject([
    { purpose: 'eval', agentRunId: null, costMicroUsd: 70 },
  ]);
  expect(await llmCallTotals(callIds)).toEqual({
    input: 200,
    output: 100,
    costMicroUsd: 70,
  });
  expect(await modelSpendToday()).toBe(70);
  await spend(999);
  expect(await llmCallTotals(callIds)).toEqual({
    input: 200,
    output: 100,
    costMicroUsd: 70,
  });
  expect(await modelSpendToday()).toBe(1069);
});
test('missing structured output is recorded before parsing fails', async () => {
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValue(
      response([{ type: 'text', text: 'not a tool', citations: null }]),
    );
  await expect(
    new AnthropicClient({ transport }).completeJson({
      system: 'Facts',
      user: 'Damaged',
      schemaName: 'facts',
      jsonSchema: { type: 'object' },
    }),
  ).rejects.toMatchObject({ code: 'LLM_INVALID_OUTPUT' });
  expect(await testDb.select().from(llmCalls)).toMatchObject([
    { costMicroUsd: 70, inputTokens: 200, outputTokens: 100 },
  ]);
});

test('reseeding preserves paid calls and detaches deleted agent run links', async () => {
  const id = await fixture();
  const [run] = await testDb
    .insert(agentRuns)
    .values({ complaintId: id })
    .returning();
  if (!run) throw new Error('Expected a run.');
  await testDb.insert(llmCalls).values({
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    inputTokens: 200,
    outputTokens: 100,
    costMicroUsd: 70,
    purpose: 'agent',
    agentRunId: run.id,
  });
  const { seedDatabase } = await import('../src/db/seed.js');
  await seedDatabase();
  expect(await testDb.select().from(llmCalls)).toMatchObject([
    { costMicroUsd: 70, agentRunId: null },
  ]);
  expect(await modelSpendToday()).toBe(70);
});
