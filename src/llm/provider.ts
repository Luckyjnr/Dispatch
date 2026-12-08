import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionMessage,
} from 'openai/resources/chat/completions';
export type ChatMessage = ChatCompletionMessageParam;
export type OpenAiTool = ChatCompletionTool;
export type AssistantMessage = ChatCompletionMessage;

export type ProviderName = 'groq' | 'anthropic';
export interface LlmClient {
  readonly provider?: ProviderName;
  readonly model?: string;
  chatWithTools(input: {
    messages: ChatMessage[];
    tools: OpenAiTool[];
  }): Promise<{
    message: AssistantMessage;
    model: string;
    usage: { inputTokens: number; outputTokens: number } | null;
    costMicroUsd?: number;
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
    json?: unknown;
    model: string;
    usage: { inputTokens: number; outputTokens: number } | null;
    costMicroUsd?: number;
    latencyMs: number;
  }>;
}

// Providers return parsed JSON; Zod at the application boundary still validates it.
export interface LlmProvider extends LlmClient {
  readonly model: string;
  readonly provider: ProviderName;
  completeJson(
    input: Parameters<LlmClient['completeJson']>[0],
  ): Promise<
    Awaited<ReturnType<LlmClient['completeJson']>> & { json: unknown }
  >;
}
export class InvalidStructuredOutputError extends Error {
  readonly code = 'LLM_INVALID_OUTPUT';
  constructor(
    readonly response: {
      model: string;
      costMicroUsd?: number;
      usage: { inputTokens: number; outputTokens: number } | null;
    },
  ) {
    super('The model returned invalid structured output.');
  }
}

export class LlmBudgetError extends Error {
  readonly code = 'LLM_BUDGET_REACHED';
  constructor() {
    super(
      'The daily model budget has been reached. Pass this complaint to a person.',
    );
  }
}
