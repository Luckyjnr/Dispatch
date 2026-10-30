import OpenAI from 'openai';
import { z } from 'zod';
import { expect, test, vi } from 'vitest';
import type { LlmClient } from '../src/llm/client.js';
import {
  callJsonWithRetry,
  processBatch,
  type JsonClient,
  type BatchEvent,
} from '../src/evals/testset-retry.js';

class FakeClient implements JsonClient {
  calls: Parameters<LlmClient['completeJson']>[0][] = [];
  constructor(private responses: (string | Error)[]) {}
  completeJson(
    input: Parameters<LlmClient['completeJson']>[0],
  ): ReturnType<LlmClient['completeJson']> {
    this.calls.push(input);
    const next = this.responses.shift();
    if (next === undefined)
      return Promise.reject(new Error('No fake response'));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({
      text: next,
      model: 'fake-model',
      usage: null,
      latencyMs: 0,
    });
  }
}
const input = {
  model: 'fake-model',
  system: 'Return the requested ids.',
  user: '[]',
  schemaName: 'ids',
  jsonSchema: {},
};
const schema = z.strictObject({ ids: z.array(z.number()) });
const failure = (code = 'json_validate_failed') =>
  new OpenAI.APIError(
    400,
    { code },
    'Never log this provider message',
    new Headers({ 'x-request-id': 'req_fake' }),
  );

test('two failures then success waits twice and logs only allowlisted retry metadata', async () => {
  const client = new FakeClient([
    failure(),
    failure('tool_use_failed'),
    '{"ids":[1]}',
  ]);
  const wait = vi.fn(() => Promise.resolve());
  const events: BatchEvent[] = [];
  expect(
    await callJsonWithRetry({
      client,
      input,
      schema,
      stage: 'writer batch 2',
      wait,
      log: (event) => events.push(event),
    }),
  ).toEqual({ ok: true, value: { ids: [1] } });
  expect(client.calls).toHaveLength(3);
  expect(wait.mock.calls).toEqual([[10000], [10000]]);
  expect(events).toEqual([
    {
      stage: 'writer batch 2',
      model: 'fake-model',
      attempt: 2,
      request_id: 'req_fake',
      event: 'retry',
    },
    {
      stage: 'writer batch 2',
      model: 'fake-model',
      attempt: 3,
      request_id: 'req_fake',
      event: 'retry',
    },
  ]);
  expect(JSON.stringify(events)).not.toContain('provider message');
});

test('three invalid replies exhaust the batch and never attempt a fourth call', async () => {
  const client = new FakeClient([
    'not JSON',
    '{"ids":"wrong type"}',
    '{"ids":null}',
  ]);
  const wait = vi.fn(() => Promise.resolve());
  expect(
    await callJsonWithRetry({
      client,
      input,
      schema,
      stage: 'labeller A batch 1',
      wait,
    }),
  ).toEqual({ ok: false });
  expect(client.calls).toHaveLength(3);
  expect(wait).toHaveBeenCalledTimes(2);
});

test.each(['json_validate_failed', 'output_parse_failed', 'tool_use_failed'])(
  'retries supported provider code %s',
  async (code) => {
    const client = new FakeClient([failure(code), '{"ids":[]}']);
    expect(
      (
        await callJsonWithRetry({
          client,
          input,
          schema,
          stage: 'batch',
          wait: () => Promise.resolve(),
        })
      ).ok,
    ).toBe(true);
  },
);

test('other errors are rethrown for safe top-level handling', async () => {
  const error = new Error('offline');
  const client = new FakeClient([error]);
  await expect(
    callJsonWithRetry({ client, input, schema, stage: 'batch' }),
  ).rejects.toBe(error);
  expect(client.calls).toHaveLength(1);
});

function batchHarness(
  client: JsonClient,
  completed = new Map<string, number[]>(),
  previousFailures = new Set<string>(),
) {
  const failures = new Set(previousFailures);
  const wait = vi.fn(() => Promise.resolve());
  const call = async (items: readonly number[], stage: string) => {
    const result = await callJsonWithRetry({
      client,
      input: { ...input, user: JSON.stringify(items) },
      schema: z.strictObject({ ids: z.array(z.number()).length(items.length) }),
      stage,
      wait,
    });
    return result.ok ? { ok: true as const, value: result.value.ids } : result;
  };
  return {
    run: () =>
      processBatch({
        items: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        stage: 'batch',
        call,
        cached: (stage) => completed.get(stage),
        failed: (stage) => stage === 'batch' && failures.has(stage),
        saveSuccess: (stage, ids) => {
          completed.set(stage, ids);
          return Promise.resolve();
        },
        saveFailure: (stage) => {
          failures.add(stage);
          return Promise.resolve();
        },
      }),
    completed,
    failures,
    wait,
  };
}

test('a failed batch of ten splits into two successful batches of five', async () => {
  const client = new FakeClient([
    'bad',
    'bad',
    'bad',
    '{"ids":[1,2,3,4,5]}',
    '{"ids":[6,7,8,9,10]}',
  ]);
  const harness = batchHarness(client);
  expect(await harness.run()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(client.calls).toHaveLength(5);
  expect(client.calls.slice(3).map((call) => call.user)).toEqual([
    '[1,2,3,4,5]',
    '[6,7,8,9,10]',
  ]);
  expect(harness.completed.size).toBe(2);
});

test('a failed batch of five is skipped while its sibling continues', async () => {
  const client = new FakeClient([
    'bad',
    'bad',
    'bad',
    'bad',
    'bad',
    'bad',
    '{"ids":[6,7,8,9,10]}',
  ]);
  const harness = batchHarness(client);
  expect(await harness.run()).toEqual([6, 7, 8, 9, 10]);
  expect(client.calls).toHaveLength(7);
  expect(harness.failures.has('batch.1')).toBe(true);
});

test('resume reuses a completed child and retries only the unfinished sibling', async () => {
  const completed = new Map([['batch.1', [1, 2, 3, 4, 5]]]);
  const client = new FakeClient(['{"ids":[6,7,8,9,10]}']);
  const harness = batchHarness(
    client,
    completed,
    new Set(['batch', 'batch.2']),
  );
  expect(await harness.run()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(client.calls).toHaveLength(1);
  expect(client.calls[0]?.user).toBe('[6,7,8,9,10]');
});
