import { staffDirectory, staffName } from '../auth/staff.js';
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
import { db } from '../db/client.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../db/schema.js';
import { activityActions, describeActivity } from './activity.js';
import { plainRefundReason } from '../../shared/problem-labels.js';
import { ApiError } from './errors.js';
import { modelSpendToday } from '../llm/budget.js';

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
    modelSpendTodayMicroUsd: await modelSpendToday(),
    paid: await total(['succeeded']),
    approved: await total(['approved']),
    waiting: await total(['pending_approval']),
    outcomes,
  };
}

export async function pendingApprovals() {
  const rows = await db
    .select({
      id: refunds.id,
      complaintId: refunds.complaintId,
      customerName: customers.name,
      orderNumber: orders.orderNumber,
      amount: refunds.amount,
      currency: refunds.currency,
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
    reason: plainRefundReason(row.reason),
  }));
}

export async function activity(limit: number) {
  const rows = await db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      actor: auditLog.actor,
      approvedBy: refunds.approvedBy,
      data: auditLog.data,
      time: auditLog.createdAt,
      name: customers.name,
      amount: refunds.amount,
      complaintId: sql<
        string | null
      >`coalesce(${refunds.complaintId}, ${complaints.id})`,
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
    .where(
      and(
        inArray(auditLog.action, [...activityActions]),
        sql`(${auditLog.action} <> 'refund.requested' or ${auditLog.data}->>'status' = 'pending_approval')`,
        sql`(${auditLog.action} <> 'agent.finished' or ${auditLog.data}->>'status' = 'no_refund')`,
        sql`(${auditLog.action} <> 'refund.approved' or ${auditLog.actor} = 'human')`,
      ),
    )
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
    .limit(limit);
  const directory = await staffDirectory(db);
  return rows.flatMap((row) => {
    const event = describeActivity({
      ...row,
      approvedBy: staffName(row.approvedBy, directory),
    });
    return event
      ? [
          {
            id: row.id.toString(),
            complaintId: row.complaintId,
            ...event,
            time: row.time,
          },
        ]
      : [];
  });
}
