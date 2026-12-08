import Anthropic from '@anthropic-ai/sdk';
import type {
  Message,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/messages';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { config } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { assertDailyBudget } from './budget.js';
import { recordLlmCall } from './ledger.js';
import { safeProviderMessage, requestText } from './diagnostics.js';
import { costMicroUsd } from './cost.js';
import {
  InvalidStructuredOutputError,
  type AssistantMessage,
  type ChatMessage,
  type LlmClient,
  type LlmProvider,
} from './provider.js';

const unsupportedKeywords = new Set([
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
]);
export function toAnthropicToolSchema(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  const maps = new Set([
    'properties',
    '$defs',
    'definitions',
    'patternProperties',
  ]);
  function clean(value: unknown, schemaMap = false): unknown {
    if (Array.isArray(value)) return value.map((item) => clean(item));
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => schemaMap || !unsupportedKeywords.has(key))
        .map(([key, child]) => [
          key,
          clean(child, !schemaMap && maps.has(key)),
        ]),
    );
  }
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !unsupportedKeywords.has(key))
      .map(([key, value]) => [key, clean(value, maps.has(key))]),
  );
}
export function anthropic4xxDetail(
  error: unknown,
  protectedText: string[] = [],
): { type?: string; message?: string } {
  if (
    !(error instanceof Anthropic.APIError) ||
    typeof error.status !== 'number' ||
    error.status < 400 ||
    error.status >= 500
  )
    return {};
  const body: unknown = error.error;
  if (typeof body !== 'object' || body === null) return {};
  const detail =
    'error' in body && typeof body.error === 'object' && body.error !== null
      ? body.error
      : body;
  return {
    ...('type' in detail &&
    typeof detail.type === 'string' &&
    /^[a-z_]{2,80}$/.test(detail.type)
      ? { type: detail.type }
      : {}),
    ...('message' in detail && typeof detail.message === 'string'
      ? { message: safeProviderMessage(detail.message, protectedText) }
      : {}),
  };
}

type Request = MessageCreateParamsNonStreaming;
type Transport = (input: Request) => Promise<Message>;
export function anthropicMessage(response: Message): AssistantMessage {
  const calls = response.content.flatMap((block) =>
    block.type === 'tool_use'
      ? [
          {
            id: block.id,
            type: 'function' as const,
            function: {
              name: block.name,
              arguments: JSON.stringify(block.input),
            },
          },
        ]
      : [],
  );
  const text = response.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n');
  return {
    role: 'assistant',
    content: text || null,
    refusal: null,
    ...(calls.length ? { tool_calls: calls } : {}),
  };
}
export function anthropicConversation(
  messages: ChatMessage[],
): Pick<Request, 'messages' | 'system'> {
  const system: string[] = [];
  const result: Request['messages'] = [];
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'developer') {
      if (typeof message.content !== 'string')
        throw new Error('Only text system messages are supported.');
      system.push(message.content);
    } else if (message.role === 'tool') {
      if (typeof message.content !== 'string')
        throw new Error('Only text tool results are supported.');
      const block = {
        type: 'tool_result' as const,
        tool_use_id: message.tool_call_id,
        content: message.content,
      };
      const previous = result.at(-1);
      if (previous?.role === 'user' && Array.isArray(previous.content))
        previous.content.push(block);
      else result.push({ role: 'user', content: [block] });
    } else if (message.role === 'assistant') {
      const content: Exclude<Request['messages'][number]['content'], string> =
        [];
      if (typeof message.content === 'string' && message.content)
        content.push({ type: 'text', text: message.content });
      for (const call of message.tool_calls ?? []) {
        if (call.type !== 'function')
          throw new Error('Only function tools are supported.');
        const input: unknown = JSON.parse(call.function.arguments);
        content.push({
          type: 'tool_use',
          id: call.id,
          name: call.function.name,
          input,
        });
      }
      if (content.length) result.push({ role: 'assistant', content });
    } else if (message.role === 'user') {
      if (typeof message.content !== 'string')
        throw new Error('Only text user messages are supported.');
      result.push({ role: 'user', content: message.content });
    } else throw new Error('Unsupported conversation message.');
  }
  return { system: system.join('\n\n'), messages: result };
}
export class AnthropicClient implements LlmProvider {
  readonly provider = 'anthropic' as const;
  readonly model: string;
  private sdk?: Anthropic;
  constructor(
    private readonly options: {
      model?: string;
      transport?: Transport;
      wait?: (ms: number) => Promise<unknown>;
      beforeCall?: () => Promise<void>;
      singleAttempt?: boolean;
    } = {},
  ) {
    this.model = options.model ?? config.ANTHROPIC_MODEL;
  }
  private async call(input: Request, purpose: 'agent' | 'extract') {
    // Unknown paid models fail closed instead of silently costing zero.
    costMicroUsd('anthropic', input.model, null);
    for (let attempt = 0; ; attempt += 1) {
      await assertDailyBudget();
      await this.options.beforeCall?.();
      try {
        let response: Message;
        if (this.options.transport)
          response = await this.options.transport(input);
        else {
          if (!config.ANTHROPIC_API_KEY)
            throw new Error('ANTHROPIC_API_KEY is required.');
          this.sdk ??= new Anthropic({
            apiKey: config.ANTHROPIC_API_KEY,
            timeout: 30000,
            maxRetries: 0,
            logLevel: 'off',
          });
          response = await this.sdk.messages.create(input);
        }
        const metadata = await recordLlmCall({
          provider: this.provider,
          requestedModel: input.model,
          responseModel: response.model,
          purpose,
          usage: {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
          },
        });
        return { response, metadata };
      } catch (error) {
        const status: unknown =
          error instanceof Anthropic.APIError ? error.status : undefined;
        if (typeof status === 'number' && status >= 400 && status < 500) {
          const protectedText = input.messages.flatMap((message) =>
            requestText(message.content),
          );
          logger.error(
            {
              err: {
                status,
                errorClass:
                  error instanceof Error
                    ? error.constructor.name
                    : 'UnknownError',
                ...anthropic4xxDetail(error, protectedText),
              },
            },
            'Anthropic request rejected',
          );
        }
        const retryable =
          error instanceof Anthropic.APIConnectionError ||
          (error instanceof Anthropic.APIError &&
            (error.status === 429 || (error.status ?? 0) >= 500));
        if (!retryable || this.options.singleAttempt || attempt >= 2)
          throw error;
        const headers: unknown =
          error instanceof Anthropic.APIError ? error.headers : undefined;
        const requestId: unknown =
          error instanceof Anthropic.APIError ? error.requestID : undefined;
        const header =
          headers instanceof Headers ? headers.get('retry-after') : null;
        const seconds =
          header && /^\d+(?:\.\d+)?$/.test(header.trim())
            ? Number(header)
            : header
              ? (Date.parse(header) - Date.now()) / 1000
              : NaN;
        const maximum = Number(process.env.LLM_MAX_RETRY_WAIT_SECONDS ?? 60);
        const waitMs =
          Number.isFinite(seconds) && seconds >= 0
            ? Math.ceil(seconds * 1000)
            : 20000;
        if (!Number.isFinite(maximum) || waitMs > maximum * 1000) throw error;
        logger.warn(
          {
            err: {
              errorClass: error.constructor.name,
              ...(typeof status === 'number' ? { status } : {}),
              ...(typeof requestId === 'string'
                ? { request_id: requestId }
                : {}),
            },
            attempt: attempt + 1,
          },
          'Retrying Anthropic call',
        );
        await (this.options.wait ?? delay)(waitMs);
      }
    }
  }
  async chatWithTools(input: Parameters<LlmClient['chatWithTools']>[0]) {
    const start = performance.now();
    const recorded = await this.call(
      {
        model: this.model,
        // Haiku/Sonnet 5.5 reject temperature; omit it and use native defaults.
        thinking: { type: 'disabled' },
        max_tokens: 1024,
        ...anthropicConversation(input.messages),
        tools: input.tools.map((tool) => {
          if (tool.type !== 'function')
            throw new Error('Only function tools are supported.');
          return {
            name: tool.function.name,
            strict: true,
            description: tool.function.description,
            input_schema: {
              ...toAnthropicToolSchema(tool.function.parameters ?? {}),
              type: 'object' as const,
            },
          };
        }),
        tool_choice: { type: 'auto', disable_parallel_tool_use: true },
      },
      'agent',
    );
    const { response } = recorded;
    const metadata = {
      ...recorded.metadata,
      latencyMs: Math.round(performance.now() - start),
    };
    if (response.stop_reason === 'max_tokens')
      throw new InvalidStructuredOutputError(metadata);
    return { message: anthropicMessage(response), ...metadata };
  }
  async completeJson(input: Parameters<LlmClient['completeJson']>[0]) {
    const start = performance.now();
    const recorded = await this.call(
      {
        model: input.model ?? this.model,
        // Haiku/Sonnet 5.5 reject temperature; omit it and use native defaults.
        thinking: { type: 'disabled' },
        max_tokens: 1024,
        system: input.system,
        messages: [{ role: 'user', content: input.user }],
        tools: [
          {
            name: input.schemaName,
            strict: true,
            description: 'Return the requested structured facts.',
            input_schema: {
              ...toAnthropicToolSchema(input.jsonSchema),
              type: 'object',
            },
          },
        ],
        tool_choice: {
          type: 'tool',
          name: input.schemaName,
          disable_parallel_tool_use: true,
        },
      },
      'extract',
    );
    const { response } = recorded;
    const metadata = {
      ...recorded.metadata,
      latencyMs: Math.round(performance.now() - start),
    };
    const calls = response.content.filter((block) => block.type === 'tool_use');
    const call = calls[0];
    if (
      response.stop_reason === 'max_tokens' ||
      calls.length !== 1 ||
      !call ||
      call.name !== input.schemaName
    )
      throw new InvalidStructuredOutputError(metadata);
    return { json: call.input, text: JSON.stringify(call.input), ...metadata };
  }
}
