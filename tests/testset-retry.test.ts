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

test('429 uses retry-after and allows at most three retries before stopping', async () => {
  const limited = () =>
    new OpenAI.APIError(
      429,
      {},
      'Do not print this',
      new Headers({ 'retry-after': '75', 'x-request-id': 'req_limit' }),
    );
  const client = new FakeClient([limited(), limited(), limited(), limited()]);
  const wait = vi.fn(() => Promise.resolve());
  const events: BatchEvent[] = [];
  await expect(
    callJsonWithRetry({
      client,
      input,
      schema,
      stage: 'writer batch 2',
      wait,
      log: (event) => events.push(event),
    }),
  ).rejects.toMatchObject({
    reason: 'rate_limit',
    stage: 'writer batch 2',
    model: 'fake-model',
    message:
      'Groq rate limit reached. Progress saved. Run the same command again later to continue.',
  });
  expect(client.calls).toHaveLength(4);
  expect(wait.mock.calls).toEqual([[75000], [75000], [75000]]);
  expect(
    events.every(
      (event) =>
        event.stage === 'writer batch 2' &&
        event.model === 'fake-model' &&
        event.request_id === 'req_limit',
    ),
  ).toBe(true);
});

test('429 with no retry-after waits 60 seconds and succeeds on retry', async () => {
  const client = new FakeClient([
    new OpenAI.APIError(429, {}, 'Do not print', new Headers()),
    '{"ids":[]}',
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
  ).toEqual({ ok: true, value: { ids: [] } });
  expect(wait.mock.calls).toEqual([[60000]]);
});

test('model terms stop immediately without a wait or another call', async () => {
  const client = new FakeClient([
    new OpenAI.APIError(
      403,
      { code: 'model_terms_required' },
      'Secret provider message',
      new Headers(),
    ),
    '{"ids":[]}',
  ]);
  const wait = vi.fn(() => Promise.resolve());
  await expect(
    callJsonWithRetry({
      client,
      input,
      schema,
      stage: 'labeller B batch 1',
      wait,
    }),
  ).rejects.toMatchObject({
    reason: 'model_terms_required',
    stage: 'labeller B batch 1',
    model: 'fake-model',
    message:
      'Accept the terms for fake-model in the Groq console (Playground), then run again.',
  });
  expect(client.calls).toHaveLength(1);
  expect(wait).not.toHaveBeenCalled();
});

test('validation diagnostics contain field paths and codes, never values or unknown keys', async () => {
  const client = new FakeClient([
    '{"ids":["private-value"],"private-key":"private-value"}',
    '{"ids":[]}',
  ]);
  const events: BatchEvent[] = [];
  await callJsonWithRetry({
    client,
    input,
    schema,
    stage: 'writer batch 1',
    wait: () => Promise.resolve(),
    log: (event) => events.push(event),
  });
  const issues = events.find(
    (event) => event.event === 'validation_failed',
  )?.issues;
  expect(issues).toEqual([
    { path: 'ids.0', code: 'invalid_type' },
    { path: '<root>', code: 'unrecognized_keys' },
  ]);
  expect(JSON.stringify(events)).not.toContain('private-');
});
