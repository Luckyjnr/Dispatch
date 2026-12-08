import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import {
  complaintFactsJsonSchema,
  complaintFactsSchema,
} from '../agent/complaint-facts.js';
import { COMPLAINT_FACTS_SYSTEM_PROMPT } from '../agent/prompts.js';
import { lookupOrderTool } from '../agent/tools/lookup-order.js';
import { toOpenAiTools } from '../agent/tools/index.js';
import { anthropic4xxDetail } from './anthropic.js';
import { safeProviderMessage } from './diagnostics.js';
import { InvalidStructuredOutputError, type LlmClient } from './provider.js';

export const checkComplaint =
  'Order DSP-9001 arrived with a cracked plate. Please refund my $20.';
export type CheckReport = {
  check: 'extraction' | 'tool';
  ok: boolean;
  status: number | null;
  error: string | null;
  tokens: { input: number; output: number } | null;
  costMicroUsd: number | null;
};
export function checkError(error: unknown): {
  status: number | null;
  error: string;
} {
  const status: unknown =
    error instanceof Anthropic.APIError || error instanceof OpenAI.APIError
      ? error.status
      : undefined;
  const detail = anthropic4xxDetail(error, [checkComplaint]);
  if (detail.message)
    return {
      status: typeof status === 'number' ? status : null,
      error: detail.message,
    };
  // Only API diagnostics or our own fixed validation messages are printable.
  const message =
    error instanceof Anthropic.APIError || error instanceof OpenAI.APIError
      ? error.message
      : 'The model check failed. Check configuration, migrations and the daily budget.';
  return {
    status: typeof status === 'number' ? status : null,
    error: safeProviderMessage(message, [checkComplaint]),
  };
}
export async function checkLlm(client: LlmClient): Promise<CheckReport[]> {
  const reports: CheckReport[] = [];
  for (const kind of ['extraction', 'tool'] as const) {
    let response:
      | {
          usage: { inputTokens: number; outputTokens: number } | null;
          costMicroUsd?: number;
        }
      | undefined;
    let validationMessage: string | undefined;
    try {
      if (kind === 'extraction') {
        const result = await client.completeJson({
          system: COMPLAINT_FACTS_SYSTEM_PROMPT,
          user: `<complaint>${checkComplaint}</complaint>`,
          schemaName: 'complaint_facts',
          jsonSchema: complaintFactsJsonSchema,
        });
        response = result;
        validationMessage =
          'Structured output did not match the complaint facts schema.';
        const parsed: unknown =
          'json' in result ? result.json : JSON.parse(result.text);
        complaintFactsSchema.parse(parsed);
      } else {
        const result = await client.chatWithTools({
          messages: [
            {
              role: 'system',
              content:
                'Call lookup_order for DSP-9001. Return one tool call and no text. This is a connectivity check; no tools will be executed.',
            },
            { role: 'user', content: 'Look up DSP-9001.' },
          ],
          tools: toOpenAiTools().filter(
            (tool) => tool.function.name === 'lookup_order',
          ),
        });
        response = result;
        validationMessage = 'Expected one valid lookup_order tool call.';
        const calls = result.message.tool_calls ?? [];
        const call = calls[0];
        if (
          calls.length !== 1 ||
          call?.type !== 'function' ||
          call.function.name !== 'lookup_order'
        )
          throw new Error(validationMessage);
        const args: unknown = JSON.parse(call.function.arguments);
        const input = lookupOrderTool.input.parse(args);
        if (input.orderNumber !== 'DSP-9001')
          throw new Error(validationMessage);
      }
      reports.push({
        check: kind,
        ok: true,
        status: 200,
        error: null,
        tokens: response.usage
          ? {
              input: response.usage.inputTokens,
              output: response.usage.outputTokens,
            }
          : null,
        costMicroUsd: response.costMicroUsd ?? null,
      });
    } catch (error) {
      if (error instanceof InvalidStructuredOutputError)
        response = error.response;
      const diagnostic = response
        ? {
            status: 200,
            error:
              validationMessage ?? 'The structured model response was invalid.',
          }
        : checkError(error);
      reports.push({
        check: kind,
        ok: false,
        ...diagnostic,
        tokens: response?.usage
          ? {
              input: response.usage.inputTokens,
              output: response.usage.outputTokens,
            }
          : null,
        costMicroUsd: response?.costMicroUsd ?? null,
      });
    }
  }
  return reports;
}
