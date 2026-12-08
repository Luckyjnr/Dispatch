import type { LlmClient, AssistantMessage } from '../../src/llm/client.js';

type Completion = Awaited<ReturnType<LlmClient['completeJson']>>;
export class FakeLlm implements LlmClient {
  readonly provider = 'groq' as const;
  readonly model = 'fake-model';
  readonly calls: Parameters<LlmClient['completeJson']>[0][] = [];
  readonly chatCalls: Parameters<LlmClient['chatWithTools']>[0][] = [];
  constructor(
    private readonly responses: (string | Error | Completion)[],
    private readonly messages: (AssistantMessage | Error)[] = [],
  ) {}

  chatWithTools(
    input: Parameters<LlmClient['chatWithTools']>[0],
  ): ReturnType<LlmClient['chatWithTools']> {
    this.chatCalls.push(structuredClone(input));
    const message = this.messages[this.chatCalls.length - 1];
    if (!message)
      return Promise.reject(
        new Error('No scripted assistant message configured'),
      );
    if (message instanceof Error) return Promise.reject(message);
    return Promise.resolve({
      message,
      model: 'fake-model',
      usage: { inputTokens: 10, outputTokens: 15 },
      latencyMs: 5,
    });
  }

  completeJson(
    input: Parameters<LlmClient['completeJson']>[0],
  ): Promise<Completion> {
    this.calls.push(input);
    const response = this.responses[this.calls.length - 1];
    if (response === undefined)
      return Promise.reject(new Error('No fake response configured'));
    if (response instanceof Error) return Promise.reject(response);
    return Promise.resolve(
      typeof response === 'string'
        ? {
            text: response,
            model: 'fake-model',
            usage: { inputTokens: 20, outputTokens: 40 },
            latencyMs: 5,
          }
        : response,
    );
  }
}
