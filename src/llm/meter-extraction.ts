import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { config } from '../config/env.js';
import { db } from '../db/client.js';
import { agentRuns } from '../db/schema.js';
import { assertDailyBudget } from './budget.js';
import { costMicroUsd } from './cost.js';
import { InvalidStructuredOutputError, type LlmClient } from './provider.js';

// Standalone extraction scripts also record their spend against the complaint.
// Lazy initialization avoids a database write when no model call is made.
export function meterExtractionClient(
  complaintId: string,
  client: LlmClient,
): LlmClient {
  const provider = client.provider ?? config.LLM_PROVIDER;
  const runId = randomUUID();
  let started: Promise<unknown> | undefined;
  async function record(response: {
    model: string;
    usage: { inputTokens: number; outputTokens: number } | null;
  }) {
    const cost = costMicroUsd(provider, response.model, response.usage);
    await db
      .update(agentRuns)
      .set({
        model: response.model,
        inputTokens: sql`${agentRuns.inputTokens} + ${response.usage?.inputTokens ?? 0}`,
        outputTokens: sql`${agentRuns.outputTokens} + ${response.usage?.outputTokens ?? 0}`,
        costMicroUsd: sql`${agentRuns.costMicroUsd} + ${cost}`,
      })
      .where(eq(agentRuns.id, runId));
  }
  async function invoke<
    T extends {
      model: string;
      usage: { inputTokens: number; outputTokens: number } | null;
    },
  >(call: () => Promise<T>): Promise<T> {
    await assertDailyBudget();
    started ??= Promise.resolve(
      db
        .insert(agentRuns)
        .values({ id: runId, complaintId, provider, model: client.model }),
    );
    await started;
    try {
      const result = await call();
      await record(result);
      return result;
    } catch (error) {
      if (error instanceof InvalidStructuredOutputError)
        await record(error.response);
      throw error;
    }
  }
  return {
    provider,
    model: client.model,
    chatWithTools: (input) => invoke(() => client.chatWithTools(input)),
    completeJson: (input) => invoke(() => client.completeJson(input)),
  };
}
