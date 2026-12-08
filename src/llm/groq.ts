import { setTimeout as delay } from 'node:timers/promises';
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletion,
} from 'openai/resources/chat/completions';
import { performance } from 'node:perf_hooks';
import OpenAI from 'openai';
import { assertDailyBudget } from './budget.js';
import { recordLlmCall } from './ledger.js';
import { getLlmConfig } from './config.js';

import { LlmBudgetError, type LlmClient } from './provider.js';
export class GroqClient implements LlmClient {
  readonly provider = 'groq' as const;
  get model() {
    return this.options.model ?? getLlmConfig().LLM_MODEL;
  }
  private sdk: OpenAI | undefined;

  constructor(
    private readonly options: {
      retryRateLimits?: boolean;
      model?: string;
      beforeCall?: () => Promise<void>;
      singleAttempt?: boolean;
    } = {},
  ) {}

  private async completion(
    params: ChatCompletionCreateParamsNonStreaming,
  ): Promise<ChatCompletion> {
    const config = getLlmConfig();
    this.sdk ??= new OpenAI({
      baseURL: config.LLM_BASE_URL,
      apiKey: config.LLM_API_KEY,
      timeout: 30_000,
      maxRetries: this.options.singleAttempt ? 0 : 2,
      ...(this.options.singleAttempt ? { logLevel: 'off' as const } : {}),
      // Let our bounded retry-after policy own 429s. Keep SDK retries for
      // connection errors and server failures without multiplying 429 retries.
      fetch: async (url, init) => {
        await assertDailyBudget();
        await this.options.beforeCall?.();
        const response = await fetch(url, init);
        if (response.status !== 429) return response;
        const headers = new Headers(response.headers);
        headers.set('x-should-retry', 'false');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      },
    });
    try {
      await assertDailyBudget();
      await this.options.beforeCall?.();
      return await this.sdk.chat.completions.create(params);
    } catch (error) {
      // The SDK can wrap a budget failure from its transport as a connection error.
      let cause: unknown = error;
      for (let depth = 0; depth < 4; depth += 1) {
        if (cause instanceof LlmBudgetError) throw cause;
        cause = cause instanceof Error ? cause.cause : undefined;
      }
      if (
        this.options.singleAttempt ||
        this.options.retryRateLimits === false ||
        !(error instanceof OpenAI.APIError) ||
        error.status !== 429
      )
        throw error;
      const headers: unknown = error.headers;
      const header =
        headers instanceof Headers
          ? headers.get('retry-after')?.trim()
          : undefined;
      const parsedSeconds =
        header && /^\d+(?:\.\d+)?$/.test(header) ? Number(header) : NaN;
      const hasUsableHeader =
        Number.isFinite(parsedSeconds) && parsedSeconds >= 0;
      if (hasUsableHeader && parsedSeconds > config.LLM_MAX_RETRY_WAIT_SECONDS)
        throw error;
      const seconds = hasUsableHeader ? parsedSeconds : 20;
      await delay(seconds * 1000);
      await assertDailyBudget();
      await this.options.beforeCall?.();
      return this.sdk.chat.completions.create(params);
    }
  }

  async completeJson(
    input: Parameters<LlmClient['completeJson']>[0],
  ): Promise<
    Awaited<ReturnType<LlmClient['completeJson']>> & { json: unknown }
  > {
    const config = getLlmConfig();
    const started = performance.now();
    const response = await this.completion({
      model: input.model ?? this.model,
      temperature: 0,
      ...(config.LLM_REASONING_EFFORT
        ? { reasoning_effort: config.LLM_REASONING_EFFORT }
        : {}),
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
    const metadata = await recordLlmCall({
      provider: this.provider,
      requestedModel: input.model ?? this.model,
      responseModel: response.model,
      purpose: 'extract',
      usage: response.usage
        ? {
            inputTokens: response.usage.prompt_tokens,
            outputTokens: response.usage.completion_tokens,
          }
        : null,
    });
    const text = response.choices[0]?.message.content ?? '';
    let json: unknown;
    try {
      json = JSON.parse(text) as unknown;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      // Keep the original raw-text contract. The extractor's Zod boundary
      // rejects an undefined parsed value and owns its existing one retry.
      json = undefined;
    }
    return {
      json,
      text,
      ...metadata,
      latencyMs: Math.round(performance.now() - started),
    };
  }

  async chatWithTools(
    input: Parameters<LlmClient['chatWithTools']>[0],
  ): ReturnType<LlmClient['chatWithTools']> {
    const config = getLlmConfig();
    const started = performance.now();
    const response = await this.completion({
      model: this.model,
      temperature: 0,
      messages: input.messages,
      tools: input.tools,
      tool_choice: 'auto',
      parallel_tool_calls: false,
      ...(config.LLM_REASONING_EFFORT
        ? { reasoning_effort: config.LLM_REASONING_EFFORT }
        : {}),
    });
    const metadata = await recordLlmCall({
      provider: this.provider,
      requestedModel: this.model,
      responseModel: response.model,
      purpose: 'agent',
      usage: response.usage
        ? {
            inputTokens: response.usage.prompt_tokens,
            outputTokens: response.usage.completion_tokens,
          }
        : null,
    });
    const message = response.choices[0]?.message;
    if (!message) throw new Error('The LLM returned no assistant message.');
    return {
      message,
      ...metadata,
      latencyMs: Math.round(performance.now() - started),
    };
  }
}
