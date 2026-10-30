import { setTimeout as delay } from 'node:timers/promises';
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletion,
} from 'openai/resources/chat/completions';
import { performance } from 'node:perf_hooks';
import OpenAI from 'openai';
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionMessage,
} from 'openai/resources/chat/completions';
import { getLlmConfig } from './config.js';

export type ChatMessage = ChatCompletionMessageParam;
export type OpenAiTool = ChatCompletionTool;
export type AssistantMessage = ChatCompletionMessage;

export interface LlmClient {
  chatWithTools(input: {
    messages: ChatMessage[];
    tools: OpenAiTool[];
  }): Promise<{
    message: AssistantMessage;
    model: string;
    usage: { inputTokens: number; outputTokens: number } | null;
    latencyMs: number;
  }>;
  completeJson(input: {
    model?: string;
    system: string;
    user: string;
    schemaName: string;
    jsonSchema: Record<string, unknown>;
  }): Promise<{
    text: string;
    model: string;
    usage: { inputTokens: number; outputTokens: number } | null;
    latencyMs: number;
  }>;
}

export class OpenAiCompatibleClient implements LlmClient {
  private sdk: OpenAI | undefined;

  constructor(private readonly options: { retryRateLimits?: boolean } = {}) {}

  private async completion(
    params: ChatCompletionCreateParamsNonStreaming,
  ): Promise<ChatCompletion> {
    const config = getLlmConfig();
    this.sdk ??= new OpenAI({
      baseURL: config.LLM_BASE_URL,
      apiKey: config.LLM_API_KEY,
      timeout: 30_000,
      maxRetries: 2,
      // Let our bounded retry-after policy own 429s. Keep SDK retries for
      // connection errors and server failures without multiplying 429 retries.
      fetch: async (url, init) => {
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
      return await this.sdk.chat.completions.create(params);
    } catch (error) {
      if (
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
      return this.sdk.chat.completions.create(params);
    }
  }

  async completeJson(
    input: Parameters<LlmClient['completeJson']>[0],
  ): ReturnType<LlmClient['completeJson']> {
    const config = getLlmConfig();
    const started = performance.now();
    const response = await this.completion({
      model: input.model ?? config.LLM_MODEL,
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
    return {
      text: response.choices[0]?.message.content ?? '',
      model: response.model,
      usage: response.usage
        ? {
            inputTokens: response.usage.prompt_tokens,
            outputTokens: response.usage.completion_tokens,
          }
        : null,
      latencyMs: Math.round(performance.now() - started),
    };
  }

  async chatWithTools(
    input: Parameters<LlmClient['chatWithTools']>[0],
  ): ReturnType<LlmClient['chatWithTools']> {
    const config = getLlmConfig();
    const started = performance.now();
    const response = await this.completion({
      model: config.LLM_MODEL,
      temperature: 0,
      messages: input.messages,
      tools: input.tools,
      tool_choice: 'auto',
      parallel_tool_calls: false,
      ...(config.LLM_REASONING_EFFORT
        ? { reasoning_effort: config.LLM_REASONING_EFFORT }
        : {}),
    });
    const message = response.choices[0]?.message;
    if (!message) throw new Error('The LLM returned no assistant message.');
    return {
      message,
      model: response.model,
      usage: response.usage
        ? {
            inputTokens: response.usage.prompt_tokens,
            outputTokens: response.usage.completion_tokens,
          }
        : null,
      latencyMs: Math.round(performance.now() - started),
    };
  }
}
