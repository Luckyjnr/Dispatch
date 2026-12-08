import { and, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { agentRuns } from '../db/schema.js';
import { config } from '../config/env.js';
import { LlmBudgetError } from './provider.js';
export { LlmBudgetError } from './provider.js';
export async function modelSpendToday(): Promise<number> {
  const [row] = await db
    .select({
      amount: sql<string>`coalesce(sum(${agentRuns.costMicroUsd}), 0)::text`,
    })
    .from(agentRuns)
    .where(
      and(
        sql`${agentRuns.createdAt} >= (date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos')`,
        sql`${agentRuns.createdAt} < ((date_trunc('day', now() at time zone 'Africa/Lagos') + interval '1 day') at time zone 'Africa/Lagos')`,
      ),
    );
  const amount = Number(row?.amount ?? 0);
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new Error('Model spend cannot be represented safely.');
  return amount;
}
export async function assertDailyBudget(): Promise<void> {
  if ((await modelSpendToday()) >= config.LLM_DAILY_BUDGET_CENTS * 10_000)
    throw new LlmBudgetError();
}
