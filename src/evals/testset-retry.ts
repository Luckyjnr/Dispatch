import OpenAI from 'openai';
import { setTimeout as delay } from 'node:timers/promises';
import type { z } from 'zod';
import type { LlmClient } from '../llm/client.js';

export type BatchEvent = {
  stage: string;
  model: string;
  attempt: number;
  request_id: string | null;
  event: 'retry' | 'failed';
};
export type JsonClient = Pick<LlmClient, 'completeJson'>;

export async function callJsonWithRetry<T>(options: {
  client: JsonClient;
  input: Parameters<LlmClient['completeJson']>[0];
  schema: z.ZodType<T>;
  stage: string;
  wait?: (ms: number) => Promise<unknown>;
  log?: (event: BatchEvent) => void;
}): Promise<{ ok: true; value: T } | { ok: false }> {
  const wait = options.wait ?? delay;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let requestId: string | null = null;
    try {
      const response = await options.client.completeJson(options.input);
      let raw: unknown;
      try {
        raw = JSON.parse(response.text) as unknown;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        raw = undefined;
      }
      const parsed = options.schema.safeParse(raw);
      if (parsed.success) return { ok: true, value: parsed.data };
    } catch (error) {
      if (
        !(error instanceof OpenAI.APIError) ||
        ![
          'json_validate_failed',
          'output_parse_failed',
          'tool_use_failed',
        ].includes(error.code ?? '')
      )
        throw error;
      requestId = error.requestID ?? null;
    }
    // Never log the output, schema issues, provider message, or request input.
    options.log?.({
      stage: options.stage,
      model: options.input.model ?? 'default',
      attempt: attempt < 3 ? attempt + 1 : attempt,
      request_id: requestId,
      event: attempt < 3 ? 'retry' : 'failed',
    });
    if (attempt < 3) await wait(10000);
  }
  return { ok: false };
}

export async function processBatch<T, R>(options: {
  items: readonly T[];
  stage: string;
  call: (
    items: readonly T[],
    stage: string,
  ) => Promise<{ ok: true; value: R[] } | { ok: false }>;
  cached: (stage: string) => R[] | undefined;
  failed: (stage: string) => boolean;
  saveSuccess: (stage: string, values: R[]) => Promise<void>;
  saveFailure: (stage: string) => Promise<void>;
}): Promise<R[]> {
  const cached = options.cached(options.stage);
  if (cached !== undefined) return cached;
  if (!options.failed(options.stage)) {
    const result = await options.call(options.items, options.stage);
    if (result.ok) {
      await options.saveSuccess(options.stage, result.value);
      return result.value;
    }
    await options.saveFailure(options.stage);
  }
  if (options.items.length <= 5) return [];
  const first = await processBatch({
    ...options,
    items: options.items.slice(0, 5),
    stage: `${options.stage}.1`,
  });
  const second = await processBatch({
    ...options,
    items: options.items.slice(5),
    stage: `${options.stage}.2`,
  });
  return [...first, ...second];
}
