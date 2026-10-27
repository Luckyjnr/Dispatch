import type { LlmClient } from '../../src/llm/client.js';

type Completion = Awaited<ReturnType<LlmClient['completeJson']>>;
export class FakeLlm implements LlmClient {
  readonly calls: Parameters<LlmClient['completeJson']>[0][] = [];
  constructor(private readonly responses: (string | Error | Completion)[]) {}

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
