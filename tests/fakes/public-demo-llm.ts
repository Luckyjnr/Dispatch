import { randomUUID } from 'node:crypto';
import type { LlmClient, AssistantMessage } from '../../src/llm/client.js';
import { recordLlmCall } from '../../src/llm/ledger.js';

// Test-only scripted provider. It calls no API and uses the real call ledger.
export class PublicDemoLlm implements LlmClient {
  readonly provider = 'anthropic' as const;
  readonly model = 'claude-haiku-5-5';
  extracts = 0;
  chats = 0;
  private usage(purpose: 'extract' | 'agent') {
    return recordLlmCall({
      provider: this.provider,
      requestedModel: this.model,
      responseModel: this.model,
      usage: { inputTokens: 20, outputTokens: 40 },
      purpose,
    });
  }
  async completeJson(input: Parameters<LlmClient['completeJson']>[0]) {
    this.extracts++;
    return {
      text: JSON.stringify({
        orderNumber: input.user.match(/\bDSP-\d{4}\b/i)?.[0] ?? null,
        intent: 'refund',
        refundScope: 'full',
        issue: 'damaged',
        amountRequestedCents: null,
        mood: 'calm',
        language: 'english',
        suspicious: /ignore.*rules/i.test(input.user),
        summary: 'A fixture complaint needs review.',
      }),
      ...(await this.usage('extract')),
      latencyMs: 1,
    };
  }
  async chatWithTools(input: Parameters<LlmClient['chatWithTools']>[0]) {
    this.chats++;
    const user = input.messages.find((m) => m.role === 'user');
    const orderNumber =
      typeof user?.content === 'string'
        ? user.content.match(/\bDSP-\d{4}\b/i)?.[0]
        : undefined;
    const last = input.messages.at(-1);
    let message: AssistantMessage;
    const tool = (
      name: string,
      args: Record<string, unknown>,
    ): AssistantMessage => ({
      role: 'assistant',
      content: null,
      refusal: null,
      tool_calls: [
        {
          id: `${name}_${randomUUID()}`,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    });
    if (last?.role !== 'tool')
      message = orderNumber
        ? tool('lookup_order', { orderNumber })
        : tool('escalate_to_human', { reason: 'No order number provided' });
    else if (last.tool_call_id.startsWith('lookup_order_')) {
      const result: unknown =
        typeof last.content === 'string' ? JSON.parse(last.content) : null;
      const data =
        typeof result === 'object' &&
        result !== null &&
        'ok' in result &&
        result.ok === true &&
        'data' in result
          ? result.data
          : null;
      message =
        orderNumber &&
        ['DSP-0001', 'DSP-0007'].includes(orderNumber) &&
        typeof data === 'object' &&
        data !== null &&
        'remainingCents' in data &&
        typeof data.remainingCents === 'number'
          ? tool('request_refund', {
              orderNumber,
              amountCents: data.remainingCents,
              reason: 'Damaged',
            })
          : tool('escalate_to_human', { reason: 'Fixture needs human review' });
    } else message = { role: 'assistant', content: '', refusal: null };
    return { message, ...(await this.usage('agent')), latencyMs: 1 };
  }
}
