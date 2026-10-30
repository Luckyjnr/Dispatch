import OpenAI from 'openai';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { LlmClient } from '../llm/client.js';

export type BatchEvent = {
  stage: string;
  model: string;
  attempt: number;
  request_id: string | null;
  event: 'retry' | 'failed' | 'validation_failed' | 'rate_limit_retry';
  waitMs?: number;
  issues?: { path: string; code: string }[];
};
export type JsonClient = Pick<LlmClient, 'completeJson'>;

export class TestsetBuildStopped extends Error {
  constructor(
    public readonly stage: string,
    public readonly model: string,
    public readonly reason: 'rate_limit' | 'model_terms_required',
  ) {
    super(
      reason === 'rate_limit'
        ? 'Groq rate limit reached. Progress saved. Run the same command again later to continue.'
        : `Accept the terms for ${model} in the Groq console (Playground), then run again.`,
    );
    this.name = 'TestsetBuildStopped';
  }
}

function validationIssues<T>(
  schema: z.ZodType<T>,
  issues: z.core.$ZodIssue[],
): { path: string; code: string }[] {
  // Only schema-defined property names and numeric indices may appear in paths.
  // Unknown-key names, expected values, messages, and submitted data are omitted.
  const fields = new Set<string>();
  function collect(value: unknown) {
    if (typeof value !== 'object' || value === null) return;
    if (
      'properties' in value &&
      typeof value.properties === 'object' &&
      value.properties !== null
    ) {
      for (const name of Object.keys(value.properties)) fields.add(name);
    }
    for (const child of Object.values(value)) {
      if (Array.isArray(child)) child.forEach(collect);
      else collect(child);
    }
  }
  collect(z.toJSONSchema(schema));
  return issues.map((issue) => ({
    path:
      issue.path
        .map((part) =>
          typeof part === 'number'
            ? String(part)
            : typeof part === 'string' && fields.has(part)
              ? part
              : '<field>',
        )
        .join('.') || '<root>',
    code: issue.code,
  }));
}

export async function callJsonWithRetry<T>(options: {
  client: JsonClient;
  input: Parameters<LlmClient['completeJson']>[0];
  schema: z.ZodType<T>;
  stage: string;
  wait?: (ms: number) => Promise<unknown>;
  log?: (event: BatchEvent) => void;
}): Promise<{ ok: true; value: T } | { ok: false }> {
  const wait = options.wait ?? delay;
  const model = options.input.model ?? 'default';
  let rateLimitRetries = 0;
  let attempt = 0;
  for (let validationAttempt = 1; validationAttempt <= 3;) {
    attempt += 1;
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
      options.log?.({
        stage: options.stage,
        model,
        attempt,
        request_id: null,
        event: 'validation_failed',
        issues: validationIssues(options.schema, parsed.error.issues),
      });
    } catch (error) {
      if (!(error instanceof OpenAI.APIError)) throw error;
      if (error.code === 'model_terms_required')
        throw new TestsetBuildStopped(
          options.stage,
          model,
          'model_terms_required',
        );
      if (error.status === 429) {
        // One initial call plus at most three rate-limit retries per batch call.
        if (rateLimitRetries >= 3)
          throw new TestsetBuildStopped(options.stage, model, 'rate_limit');
        const headers: unknown = error.headers;
        const header =
          headers instanceof Headers
            ? headers.get('retry-after')?.trim()
            : undefined;
        const seconds =
          header && /^\d+(?:\.\d+)?$/.test(header) ? Number(header) : NaN;
        const waitMs =
          (Number.isFinite(seconds) && seconds >= 0 ? seconds : 60) * 1000;
        rateLimitRetries += 1;
        options.log?.({
          stage: options.stage,
          model,
          attempt: attempt + 1,
          request_id: error.requestID ?? null,
          event: 'rate_limit_retry',
          waitMs,
        });
        await wait(waitMs);
        continue;
      }
      if (
        ![
          'json_validate_failed',
          'output_parse_failed',
          'tool_use_failed',
        ].includes(error.code ?? '')
      )
        throw error;
      requestId = error.requestID ?? null;
    }
    options.log?.({
      stage: options.stage,
      model,
      attempt: validationAttempt < 3 ? attempt + 1 : attempt,
      request_id: requestId,
      event: validationAttempt < 3 ? 'retry' : 'failed',
    });
    if (validationAttempt < 3) await wait(10000);
    validationAttempt += 1;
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
