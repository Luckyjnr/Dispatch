import Anthropic from '@anthropic-ai/sdk';
import type {
  Message,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/messages';
import { afterEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  toAnthropicToolSchema,
  AnthropicClient,
  anthropic4xxDetail,
} from '../src/llm/anthropic.js';
import { complaintFactsJsonSchema } from '../src/agent/complaint-facts.js';
import { agentTools, toOpenAiTools } from '../src/agent/tools/index.js';
import { logger } from '../src/lib/logger.js';
import { requestText } from '../src/llm/diagnostics.js';
const removed = [
  '$schema',
  '$id',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minItems',
  'maxItems',
];
function assertClean(value: unknown) {
  if (Array.isArray(value)) {
    for (const item of value) assertClean(item);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const record = value as Record<string, unknown>;
  expect(Object.keys(record).filter((key) => removed.includes(key))).toEqual(
    [],
  );
  if (
    record.type === 'object' ||
    (Array.isArray(record.type) && record.type.includes('object'))
  )
    expect(record.additionalProperties).toBe(false);
  for (const child of Object.values(record)) assertClean(child);
}
afterEach(() => vi.unstubAllEnvs());
test.each([
  ['complaint facts', complaintFactsJsonSchema] as const,
  ...agentTools.map((tool) => [tool.name, z.toJSONSchema(tool.input)] as const),
])(
  '%s schema is cleaned without mutation or loss of strict object structure',
  (_name, schema) => {
    const before = structuredClone(schema);
    const clean = toAnthropicToolSchema(schema);
    assertClean(clean);
    expect(schema).toEqual(before);
    expect(clean).not.toBe(schema);
    expect(clean.required).toEqual(schema.required);
    expect(Object.keys(clean.properties as object)).toEqual(
      Object.keys(schema.properties ?? {}),
    );
  },
);
test('nested definitions, nullable alternatives and keyword-like property names survive', () => {
  const original = {
    $schema: 'draft',
    $id: 'id',
    type: 'object',
    additionalProperties: false,
    required: ['format', 'amount'],
    properties: {
      format: {
        type: 'string',
        minLength: 1,
        maxLength: 20,
        pattern: 'a',
        format: 'email',
        description: 'A format name.',
      },
      amount: {
        anyOf: [
          {
            type: 'integer',
            minimum: 0,
            maximum: 100,
            exclusiveMinimum: -1,
            exclusiveMaximum: 101,
            multipleOf: 1,
          },
          { type: 'null' },
        ],
      },
      items: {
        type: 'array',
        minItems: 1,
        maxItems: 2,
        items: { type: 'object', properties: {}, additionalProperties: false },
      },
    },
    $defs: {
      child: {
        type: 'object',
        properties: {
          value: { type: 'string', enum: ['a', 'b'], minLength: 1 },
        },
        required: ['value'],
        additionalProperties: false,
      },
    },
  };
  const result = toAnthropicToolSchema(original);
  expect(result).not.toHaveProperty('$schema');
  expect(result.properties).toMatchObject({
    format: { type: 'string', description: 'A format name.' },
    amount: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
  });
  expect(result.$defs).toMatchObject({
    child: {
      additionalProperties: false,
      properties: { value: { type: 'string', enum: ['a', 'b'] } },
    },
  });
  expect(original.properties.format.minLength).toBe(1);
});
test('both Anthropic methods send cleaned real schemas', async () => {
  const reply = {
    model: 'claude-haiku-5-5',
    usage: { input_tokens: 1, output_tokens: 1 },
    stop_reason: 'end_turn',
    content: [
      { type: 'tool_use', name: 'complaint_facts', id: 'tool_fake', input: {} },
    ],
  } as Message;
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockResolvedValue(reply);
  const client = new AnthropicClient({ transport });
  await client.completeJson({
    system: 'Facts',
    user: 'Fixed sample',
    schemaName: 'complaint_facts',
    jsonSchema: complaintFactsJsonSchema,
  });
  await client.chatWithTools({
    messages: [{ role: 'user', content: 'Fixed sample' }],
    tools: toOpenAiTools(),
  });
  for (const [input] of transport.mock.calls)
    for (const tool of input.tools ?? [])
      if ('input_schema' in tool) assertClean(tool.input_schema);
});
test('4xx logs only safe type/message, removing keys, customer snippets and request bodies', async () => {
  const customer = 'UniqueCustomerSecret arrived shattered.';
  const key = 'sk-ant-fixture-secret';
  vi.stubEnv('ANTHROPIC_API_KEY', key);
  const message = `Unsupported minimum in input_schema. ${key} UniqueCustomerSecret shattered. ${'x'.repeat(400)}`;
  const failure = new Anthropic.APIError(
    400,
    { type: 'invalid_request_error', message, request: { body: customer } },
    'Unsafe top-level SDK message',
    new Headers(),
  );
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockRejectedValue(failure);
  const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  try {
    await expect(
      new AnthropicClient({ transport }).completeJson({
        system: 'Facts',
        user: `<complaint>${customer}</complaint>`,
        schemaName: 'facts',
        jsonSchema: { type: 'object' },
      }),
    ).rejects.toBe(failure);
    const detail = anthropic4xxDetail(failure, [customer]);
    expect(detail.type).toBe('invalid_request_error');
    expect(detail.message).toHaveLength(300);
    expect(detail.message).toContain('Unsupported minimum in input_schema.');
    expect(log).toHaveBeenCalledExactlyOnceWith(
      { err: { status: 400, errorClass: 'APIError', ...detail } },
      'Anthropic request rejected',
    );
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /sk-ant-|UniqueCustomerSecret|shattered|Unsafe top-level|"body"/,
    );
    const body = new Anthropic.APIError(
      400,
      {
        error: {
          type: 'invalid_request_error',
          message: 'Schema failed. Request: {"messages":["private payload"]}',
        },
      },
      undefined,
      new Headers(),
    );
    expect(anthropic4xxDetail(body).message).not.toContain('private payload');
  } finally {
    log.mockRestore();
  }
});
test('non-4xx diagnostics do not expose provider message text', () => {
  const failure = new Anthropic.APIError(
    500,
    { type: 'api_error', message: 'private text' },
    undefined,
    new Headers(),
  );
  expect(anthropic4xxDetail(failure)).toEqual({});
  expect(
    requestText('<complaint>First </complaint> secret tail</complaint>'),
  ).toEqual(['First </complaint> secret tail']);
});
test('single-attempt mode does not retry a 429', async () => {
  const failure = new Anthropic.APIError(
    429,
    { type: 'rate_limit_error', message: 'Limited' },
    undefined,
    new Headers({ 'retry-after': '1' }),
  );
  const transport = vi
    .fn<(input: MessageCreateParamsNonStreaming) => Promise<Message>>()
    .mockRejectedValue(failure);
  const wait = vi.fn<(ms: number) => Promise<void>>();
  await expect(
    new AnthropicClient({ transport, wait, singleAttempt: true }).chatWithTools(
      { messages: [{ role: 'user', content: 'Hello' }], tools: [] },
    ),
  ).rejects.toBe(failure);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(wait).not.toHaveBeenCalled();
});
