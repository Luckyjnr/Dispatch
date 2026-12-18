import { setTimeout as delay } from 'node:timers/promises';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { config } from '../config/env.js';
import { db } from '../db/client.js';
import { agentRuns, complaints, refunds } from '../db/schema.js';
import { seededComplaintIds } from '../db/seed.js';
import { withDemoTime } from '../db/demo-dates.js';
import { CaseAlreadyHandledError, runAgent } from '../agent/run-agent.js';
import type { LlmClient } from '../llm/client.js';
import { createLlmClient } from '../llm/factory.js';
import { assertDailyBudget, LlmBudgetError } from '../llm/budget.js';
import { llmCallTotals, withLlmContext } from '../llm/ledger.js';
import type { RefundGateway } from '../refunds/gateway.js';
import { stripeGateway } from '../refunds/stripe-gateway.js';
import { executeRefund } from '../refunds/service.js';
import {
  assertPublicDemo,
  type PublicDemoEnvironment,
  PublicDemoSafetyError,
} from './public-demo-options.js';

export async function preparePublicDemo({
  args,
  environment = config,
  llm,
  gateway = stripeGateway,
  wait = delay,
}: {
  args: string[];
  environment?: PublicDemoEnvironment;
  llm?: LlmClient;
  gateway?: RefundGateway;
  wait?: (milliseconds: number) => Promise<unknown>;
}) {
  // Reject before querying, claiming a case, calling models or paying refunds.
  assertPublicDemo(environment, args);
  const rows = await db
    .select({ id: complaints.id, createdAt: complaints.createdAt })
    .from(complaints)
    .where(inArray(complaints.id, [...seededComplaintIds]))
    .orderBy(complaints.id);
  if (rows.length !== seededComplaintIds.length)
    throw new PublicDemoSafetyError(
      'Seed all 20 demo complaints before preparing the public demo.',
    );
  const handled = new Set(
    (
      await db
        .select({ id: agentRuns.complaintId })
        .from(agentRuns)
        .where(inArray(agentRuns.complaintId, [...seededComplaintIds]))
    ).map((row) => row.id),
  );
  const callIds: string[] = [];
  let processed = 0,
    paid = 0,
    budgetReached = false;
  let client = llm;

  async function payApproved() {
    const candidates = await db
      .select({ id: refunds.id, createdAt: refunds.createdAt })
      .from(refunds)
      .where(
        and(
          inArray(refunds.complaintId, [...seededComplaintIds]),
          eq(refunds.status, 'approved'),
        ),
      )
      .orderBy(refunds.createdAt, refunds.id);
    for (const refund of candidates) {
      const result = await withDemoTime(refund.createdAt, () =>
        executeRefund(refund.id, gateway),
      );
      if (result?.status === 'succeeded') paid++;
    }
  }
  for (const row of rows) {
    if (handled.has(row.id)) continue;
    try {
      await assertDailyBudget();
    } catch (error) {
      if (!(error instanceof LlmBudgetError)) throw error;
      budgetReached = true;
      break;
    }
    if (processed > 0)
      await wait(config.LLM_PROVIDER === 'anthropic' ? 1000 : 15000);
    const activeClient = (client ??= createLlmClient());
    let result: Awaited<ReturnType<typeof runAgent>>;
    try {
      result = await withDemoTime(row.createdAt, () =>
        withLlmContext({ callIds }, () =>
          runAgent(row.id, activeClient, {
            guard: true,
            onlyIfUnhandled: true,
          }),
        ),
      );
    } catch (error) {
      if (error instanceof CaseAlreadyHandledError) continue;
      throw error;
    }
    processed++;
    await payApproved();
    const [saved] = await db
      .select({ error: agentRuns.error })
      .from(agentRuns)
      .where(eq(agentRuns.id, result.runId));
    if (saved?.error === 'LLM_BUDGET_REACHED') {
      budgetReached = true;
      break;
    }
  }
  // Recover an approved request if an earlier invocation stopped before payout.
  await payApproved();
  const [waiting] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(refunds)
    .where(
      and(
        inArray(refunds.complaintId, [...seededComplaintIds]),
        eq(refunds.status, 'pending_approval'),
      ),
    );
  const [escalated] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(complaints)
    .where(
      and(
        inArray(complaints.id, [...seededComplaintIds]),
        eq(complaints.status, 'needs_human'),
      ),
    );
  const totals = await llmCallTotals(callIds);
  return {
    processed,
    paid,
    waitingForApproval: waiting?.count ?? 0,
    escalated: escalated?.count ?? 0,
    costMicroUsd: totals.costMicroUsd,
    budgetReached,
  };
}
export function publicDemoSummary(
  result: Awaited<ReturnType<typeof preparePublicDemo>>,
): string {
  return `Public demo: ${String(result.processed)} complaint${result.processed === 1 ? '' : 's'} processed; ${String(result.paid)} refund${result.paid === 1 ? '' : 's'} paid; ${String(result.waitingForApproval)} waiting for approval; ${String(result.escalated)} escalated; LLM cost $${(result.costMicroUsd / 1000000).toFixed(6)}.${result.budgetReached ? ' Daily budget reached; stopped cleanly.' : ''}`;
}
