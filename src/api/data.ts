import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gte,
  inArray,
  sql,
  sum,
} from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../db/schema.js';
import { ApiError } from './errors.js';

function integer(value: string | number | null | undefined) {
  const result = Number(value ?? 0);
  if (!Number.isSafeInteger(result))
    throw new ApiError(
      500,
      'TOTAL_UNAVAILABLE',
      'The dashboard total could not be represented safely.',
    );
  return result;
}
export async function dashboardSummary() {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const [handled] = await db
    .select({ count: countDistinct(agentRuns.complaintId) })
    .from(agentRuns)
    .where(gte(agentRuns.createdAt, today));
  const total = async (statuses: (typeof refunds.$inferSelect.status)[]) => {
    const [row] = await db
      .select({ cents: sum(refunds.amount), count: count() })
      .from(refunds)
      .where(inArray(refunds.status, statuses));
    return { cents: integer(row?.cents), count: integer(row?.count) };
  };
  const latest = await db
    .selectDistinctOn([agentRuns.complaintId], { outcome: agentRuns.outcome })
    .from(agentRuns)
    .orderBy(
      agentRuns.complaintId,
      desc(agentRuns.createdAt),
      desc(agentRuns.id),
    );
  const outcomes = {
    refund_requested: 0,
    escalated: 0,
    no_refund: 0,
    not_a_refund: 0,
  };
  for (const row of latest) {
    if (
      row.outcome === 'refund_requested' ||
      row.outcome === 'escalated' ||
      row.outcome === 'no_refund' ||
      row.outcome === 'not_a_refund'
    )
      outcomes[row.outcome] += 1;
  }
  return {
    handledToday: integer(handled?.count),
    refunded: await total(['succeeded', 'approved']),
    waiting: await total(['pending_approval']),
    outcomes,
  };
}

export async function pendingApprovals() {
  const rows = await db
    .select({
      id: refunds.id,
      customerName: customers.name,
      orderNumber: orders.orderNumber,
      amount: refunds.amount,
      complaintText: complaints.body,
      reason: refunds.reason,
    })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(complaints, eq(complaints.id, refunds.complaintId))
    .where(eq(refunds.status, 'pending_approval'))
    .orderBy(refunds.createdAt, refunds.id);
  return rows.map((row) => ({
    ...row,
    reason: row.reason.replace(/\s+/g, ' ').trim(),
  }));
}

const eventData = z.object({
  status: z.string().optional(),
  amount: z.number().int().optional(),
});
export async function activity(limit: number) {
  const rows = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      data: auditLog.data,
      time: auditLog.createdAt,
      name: customers.name,
      amount: refunds.amount,
    })
    .from(auditLog)
    .leftJoin(
      refunds,
      and(
        eq(auditLog.entityType, 'refund'),
        sql`${refunds.id}::text = ${auditLog.entityId}`,
      ),
    )
    .leftJoin(orders, eq(orders.id, refunds.orderId))
    .leftJoin(
      complaints,
      and(
        eq(auditLog.entityType, 'complaint'),
        sql`${complaints.id}::text = ${auditLog.entityId}`,
      ),
    )
    .leftJoin(
      customers,
      sql`${customers.id} = coalesce(${orders.customerId}, ${complaints.customerId})`,
    )
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
  return rows.map((row) => {
    const parsed = eventData.safeParse(row.data);
    const data = parsed.success ? parsed.data : {};
    const name = row.name ?? 'a customer';
    const amount = `$${((row.amount ?? data.amount ?? 0) / 100).toFixed(2)}`;
    let kind: 'refunded' | 'waiting' | 'escalated' | 'no_refund' | 'other' =
      'other';
    let message = 'Recorded an account activity.';
    if (row.action === 'refund.succeeded') {
      kind = 'refunded';
      message = `Refunded ${name} ${amount}.`;
    } else if (
      row.action === 'refund.requested' &&
      data.status === 'pending_approval'
    ) {
      kind = 'waiting';
      message = `${name}'s ${amount} refund is waiting for approval.`;
    } else if (row.action === 'complaint.escalated') {
      kind = 'escalated';
      message = `Passed ${name}'s complaint to a human.`;
    } else if (row.action === 'refund.approved')
      message = `Approved ${name}'s ${amount} refund.`;
    else if (row.action === 'refund.rejected') {
      kind = 'no_refund';
      message = `Declined ${name}'s refund request.`;
    } else if (row.action === 'agent.finished' && data.status === 'no_refund') {
      kind = 'no_refund';
      message = `Closed ${name}'s complaint without a new refund.`;
    }
    return { id: row.id.toString(), kind, message, time: row.time };
  });
}

export async function complaintList() {
  return db
    .select({
      id: complaints.id,
      customerName: customers.name,
      orderNumber: complaints.orderNumberMentioned,
      body: complaints.body,
      status: complaints.status,
      createdAt: complaints.createdAt,
    })
    .from(complaints)
    .innerJoin(customers, eq(customers.id, complaints.customerId))
    .orderBy(desc(complaints.createdAt), complaints.id);
}
export async function complaintDetail(id: string) {
  const [complaint] = await db
    .select({
      id: complaints.id,
      customerName: customers.name,
      orderNumber: complaints.orderNumberMentioned,
      body: complaints.body,
      status: complaints.status,
      createdAt: complaints.createdAt,
    })
    .from(complaints)
    .innerJoin(customers, eq(customers.id, complaints.customerId))
    .where(eq(complaints.id, id));
  if (!complaint)
    throw new ApiError(404, 'NOT_FOUND', 'The complaint was not found.');
  const [latestRun] = await db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.complaintId, id))
    .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
    .limit(1);
  return { ...complaint, latestRun: latestRun ?? null };
}
