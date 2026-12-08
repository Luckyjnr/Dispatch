import { AsyncLocalStorage } from 'node:async_hooks';
import { inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { llmCalls } from '../db/schema.js';
import { logger } from '../lib/logger.js';
import { costMicroUsd } from './cost.js';
import type { ProviderName } from './provider.js';
export type CallContext = {
  purpose?: 'agent' | 'extract' | 'eval';
  agentRunId?: string;
  callIds?: string[];
};
const context = new AsyncLocalStorage<CallContext>();
export function withLlmContext<T>(value: CallContext, call: () => T): T {
  return context.run({ ...context.getStore(), ...value }, call);
}
export function withAgentRun<T>(agentRunId: string, call: () => T): T {
  return withLlmContext(
    { agentRunId, purpose: context.getStore()?.purpose ?? 'agent' },
    call,
  );
}
// Called only by provider adapters, before parsing or validating any output.
export async function recordLlmCall(input: {
  provider: ProviderName;
  requestedModel: string;
  responseModel: string;
  usage: { inputTokens: number; outputTokens: number } | null;
  purpose: 'agent' | 'extract';
}) {
  const cost = costMicroUsd(input.provider, input.requestedModel, input.usage);
  const current = context.getStore();
  const [row] = await db
    .insert(llmCalls)
    .values({
      provider: input.provider,
      model: input.requestedModel,
      inputTokens: input.usage?.inputTokens ?? 0,
      outputTokens: input.usage?.outputTokens ?? 0,
      costMicroUsd: cost,
      purpose: current?.purpose ?? input.purpose,
      agentRunId: current?.agentRunId ?? null,
    })
    .returning({ id: llmCalls.id });
  if (!row) throw new Error('The model call could not be recorded.');
  current?.callIds?.push(row.id);
  if (input.responseModel !== input.requestedModel)
    logger.info({
      requestedModel: input.requestedModel,
      responseModel: input.responseModel,
    });
  return {
    model: input.requestedModel,
    usage: input.usage,
    costMicroUsd: cost,
  };
}
export async function llmCallTotals(ids: string[]) {
  if (!ids.length) return { input: 0, output: 0, costMicroUsd: 0 };
  const [row] = await db
    .select({
      input: sql<string>`coalesce(sum(${llmCalls.inputTokens}), 0)::text`,
      output: sql<string>`coalesce(sum(${llmCalls.outputTokens}), 0)::text`,
      cost: sql<string>`coalesce(sum(${llmCalls.costMicroUsd}), 0)::text`,
    })
    .from(llmCalls)
    .where(inArray(llmCalls.id, ids));
  const values = [row?.input ?? '0', row?.output ?? '0', row?.cost ?? '0'].map(
    Number,
  );
  if (values.some((value) => !Number.isSafeInteger(value) || value < 0))
    throw new Error('Model call totals cannot be represented safely.');
  return {
    input: values[0] ?? 0,
    output: values[1] ?? 0,
    costMicroUsd: values[2] ?? 0,
  };
}
