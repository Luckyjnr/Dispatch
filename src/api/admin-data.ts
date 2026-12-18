import { and, count, desc, eq, ilike, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { refundListQuery, runListQuery } from '../../shared/admin-pages.js';
import { staffDirectory, staffName } from '../auth/staff.js';
import { db } from '../db/client.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../db/schema.js';
import { config } from '../config/env.js';
import { modelSpendToday } from '../llm/budget.js';
import { withoutEmailAddresses } from './privacy.js';
import { describeStep, savedStep } from './trace.js';
import { ApiError } from './errors.js';

const firstName = (name: string | null) =>
  name?.trim().split(/\s+/)[0] || 'Customer';
const pattern = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;
function dates(column: SQL, input: { from?: string; to?: string }) {
  return and(
    input.from
      ? sql`${column} >= ${input.from}::date at time zone 'UTC'`
      : undefined,
    input.to
      ? sql`${column} < (${input.to}::date + interval '1 day') at time zone 'UTC'`
      : undefined,
  );
}
const payments = db
  .select({
    refundId: auditLog.entityId,
    paidAt: sql<Date>`min(${auditLog.createdAt})`
      .mapWith(auditLog.createdAt)
      .as('paid_at'),
  })
  .from(auditLog)
  .where(
    and(
      eq(auditLog.entityType, 'refund'),
      eq(auditLog.action, 'refund.succeeded'),
    ),
  )
  .groupBy(auditLog.entityId)
  .as('payments');
export async function refundList(input: z.output<typeof refundListQuery>) {
  const search = and(
    input.q ? ilike(orders.orderNumber, pattern(input.q)) : undefined,
    dates(sql`${refunds.createdAt}`, input),
  );
  const where = and(
    search,
    input.status === 'all' ? undefined : eq(refunds.status, input.status),
  );
  const [totalRow] = await db
    .select({ count: count() })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .where(where);
  const rows = await db
    .select({
      refund: refunds,
      orderNumber: orders.orderNumber,
      name: customers.name,
      paidAt: payments.paidAt,
    })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(payments, sql`${payments.refundId} = ${refunds.id}::text`)
    .where(where)
    .orderBy(desc(refunds.createdAt), desc(refunds.id))
    .limit(input.limit)
    .offset((input.page - 1) * input.limit);
  const directory = await staffDirectory(db);
  const groups = await db
    .select({ status: refunds.status, count: count() })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .where(search)
    .groupBy(refunds.status);
  const counts: Record<string, number> = { all: 0 };
  for (const group of groups) {
    counts[group.status] = group.count;
    counts.all = (counts.all ?? 0) + group.count;
  }
  const totals = async (
    status: 'succeeded' | 'pending_approval',
    monthly = false,
  ) =>
    db
      .select({
        currency: refunds.currency,
        cents: sql<number>`coalesce(sum(${refunds.amount}), 0)::bigint`.mapWith(
          Number,
        ),
        count: count(),
      })
      .from(refunds)
      .leftJoin(payments, sql`${payments.refundId} = ${refunds.id}::text`)
      .where(
        and(
          eq(refunds.status, status),
          monthly
            ? and(
                sql`${payments.paidAt} >= (date_trunc('month', now() at time zone 'UTC') at time zone 'UTC')`,
                sql`${payments.paidAt} < ((date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC')`,
              )
            : undefined,
        ),
      )
      .groupBy(refunds.currency)
      .orderBy(refunds.currency);
  const [failed] = await db
    .select({ count: count() })
    .from(refunds)
    .where(eq(refunds.status, 'failed'));
  const total = totalRow?.count ?? 0;
  return {
    items: rows.map(({ refund, orderNumber, name, paidAt }) => ({
      id: refund.id,
      complaintId: refund.complaintId,
      orderNumber,
      customerName: firstName(name),
      amountCents: refund.amount,
      currency: refund.currency,
      status: refund.status,
      createdAt: refund.createdAt,
      approvedBy: staffName(refund.approvedBy, directory),
      paidAt,
    })),
    counts,
    total,
    page: input.page,
    limit: input.limit,
    pages: Math.ceil(total / input.limit),
    summary: {
      paidThisMonth: await totals('succeeded', true),
      waiting: await totals('pending_approval'),
      failed: failed?.count ?? 0,
    },
  };
}
const suspicious = sql<boolean>`coalesce(${agentRuns.facts}->>'suspicious', 'false') = 'true'`;
const guardrail = sql<boolean>`jsonb_path_exists(${agentRuns.steps}, '$[*] ? (@.kind == "guardrail" || (@.by == "code" && @.tool == "escalate_to_human" && @.args.reason == "Suspicious message (possible prompt injection)"))')`;
const runFields = {
  id: agentRuns.id,
  complaintId: agentRuns.complaintId,
  orderNumber: complaints.orderNumberMentioned,
  name: customers.name,
  createdAt: agentRuns.createdAt,
  model: agentRuns.model,
  provider: agentRuns.provider,
  outcome: agentRuns.outcome,
  inputTokens: agentRuns.inputTokens,
  outputTokens: agentRuns.outputTokens,
  costMicroUsd: agentRuns.costMicroUsd,
  latencyMs: agentRuns.latencyMs,
  guardrail,
  suspicious,
};
const runBase = () =>
  db
    .select(runFields)
    .from(agentRuns)
    .innerJoin(complaints, eq(complaints.id, agentRuns.complaintId))
    .innerJoin(customers, eq(customers.id, complaints.customerId));
export async function runList(input: z.output<typeof runListQuery>) {
  const flagged = sql`(${guardrail} or ${suspicious})`;
  const where = and(
    dates(sql`${agentRuns.createdAt}`, input),
    input.q
      ? ilike(complaints.orderNumberMentioned, pattern(input.q))
      : undefined,
    input.outcome === 'all' ? undefined : eq(agentRuns.outcome, input.outcome),
    input.flagged === 'all'
      ? undefined
      : input.flagged === 'yes'
        ? flagged
        : sql`not ${flagged}`,
  );
  const [totalRow] = await db
    .select({ count: count() })
    .from(agentRuns)
    .innerJoin(complaints, eq(complaints.id, agentRuns.complaintId))
    .where(where);
  const rows = await runBase()
    .where(where)
    .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
    .limit(input.limit)
    .offset((input.page - 1) * input.limit);
  const total = totalRow?.count ?? 0;
  return {
    items: rows.map(({ name, ...row }) => ({
      ...row,
      customerName: firstName(name),
    })),
    total,
    page: input.page,
    limit: input.limit,
    pages: Math.ceil(total / input.limit),
    budget: {
      spentMicroUsd: await modelSpendToday(),
      limitCents: config.LLM_DAILY_BUDGET_CENTS,
      timezone: 'Africa/Lagos' as const,
    },
  };
}
export async function runDetail(id: string, role: 'admin' | 'viewer') {
  const [row] = await runBase().where(eq(agentRuns.id, id));
  if (!row)
    throw new ApiError(404, 'NOT_FOUND', 'The agent run was not found.');
  const [saved] = await db.select().from(agentRuns).where(eq(agentRuns.id, id));
  if (!saved)
    throw new ApiError(404, 'NOT_FOUND', 'The agent run was not found.');
  const parsed = z.array(savedStep).safeParse(saved.steps);
  const steps = (parsed.success ? parsed.data : []).map((step) => ({
    n: step.n,
    ...describeStep(step),
    ...(role === 'admin'
      ? { raw: { tool: step.tool, args: step.args, result: step.result } }
      : {}),
  }));
  const { name, ...run } = row;
  const result = {
    run: {
      ...run,
      customerName: firstName(name),
      reply: saved.finalReply,
      retries: saved.retries,
      repairs: saved.repairs,
      usedFallbackReply: saved.usedFallbackReply,
      failed: Boolean(saved.error),
    },
    steps,
  };
  return role === 'admin' ? result : withoutEmailAddresses(result);
}
