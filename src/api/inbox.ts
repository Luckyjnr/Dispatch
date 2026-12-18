import { caseHistory } from './case-history.js';
import { hideAddresses, withoutEmailAddresses } from './privacy.js';
import { staffDirectory, staffName } from '../auth/staff.js';
import { and, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  emails,
  orders,
  refunds,
  slackNotifications,
} from '../db/schema.js';
import { config } from '../config/env.js';
import { plainRefundReason } from '../../shared/problem-labels.js';
import { ApiError } from './errors.js';
import { describeStep, savedStep } from './trace.js';

export const statuses = [
  'all',
  'waiting',
  'human',
  'refunded',
  'already',
  'other',
  'unhandled',
] as const;
const cursorSchema = z.strictObject({
  at: z.iso.datetime({ offset: true }),
  id: z.uuid(),
});
export const inboxQuery = z.strictObject({
  status: z.enum(statuses).default('all'),
  q: z.string().trim().max(200).default(''),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z
    .string()
    .max(500)
    .optional()
    .transform((value, ctx) => {
      if (!value) return undefined;
      try {
        return cursorSchema.parse(
          JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
        );
      } catch {
        ctx.addIssue({ code: 'custom', message: 'Invalid cursor' });
        return z.NEVER;
      }
    }),
});
const latestRuns = db
  .selectDistinctOn([agentRuns.complaintId])
  .from(agentRuns)
  .orderBy(agentRuns.complaintId, desc(agentRuns.createdAt), desc(agentRuns.id))
  .as('latest_runs');
const latestRefunds = db
  .selectDistinctOn([refunds.complaintId])
  .from(refunds)
  .orderBy(refunds.complaintId, desc(refunds.createdAt), desc(refunds.id))
  .as('latest_refunds');
const category = sql<string>`case
  when ${latestRefunds.status} = 'pending_approval' then 'waiting'
  when ${latestRuns.outcome} = 'not_a_refund' then 'other'
  when ${complaints.status} = 'needs_human' or ${latestRuns.outcome} = 'escalated' then 'human'
  when ${latestRefunds.status} in ('approved', 'processing', 'succeeded') then 'refunded'
  when ${latestRuns.outcome} = 'no_refund' then 'already'
  else 'unhandled' end`;
export async function complaintList(input: z.output<typeof inboxQuery>) {
  const pattern = `%${input.q.replace(/[\\%_]/g, '\\$&')}%`;
  const search = input.q
    ? or(
        ilike(customers.name, pattern),
        ilike(customers.email, pattern),
        ilike(complaints.orderNumberMentioned, pattern),
        ilike(complaints.body, pattern),
      )
    : undefined;
  const base = () =>
    db
      .select({
        id: complaints.id,
        customerName: customers.name,
        orderNumber: complaints.orderNumberMentioned,
        preview: sql<string>`left(${complaints.body}, 140)`,
        status: category.as('inbox_status'),
        amount: latestRefunds.amount,
        currency: latestRefunds.currency,
        refundStatus: latestRefunds.status,
        createdAt: complaints.createdAt,
        cursorAt: sql<string>`to_char(${complaints.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(complaints)
      .innerJoin(customers, eq(customers.id, complaints.customerId))
      .leftJoin(latestRuns, eq(latestRuns.complaintId, complaints.id))
      .leftJoin(latestRefunds, eq(latestRefunds.complaintId, complaints.id));
  const counts = {
    all: 0,
    waiting: 0,
    human: 0,
    refunded: 0,
    already: 0,
    other: 0,
    unhandled: 0,
  };
  // Counts include the search but not the active tab or cursor.
  const groups = await db
    .select({ status: category, count: sql<number>`count(*)::int` })
    .from(complaints)
    .innerJoin(customers, eq(customers.id, complaints.customerId))
    .leftJoin(latestRuns, eq(latestRuns.complaintId, complaints.id))
    .leftJoin(latestRefunds, eq(latestRefunds.complaintId, complaints.id))
    .where(search)
    .groupBy(category);
  for (const group of groups) {
    const key = z.enum(statuses).parse(group.status);
    counts[key] = group.count;
    counts.all += group.count;
  }
  const cursor = input.cursor;
  const rows = await base()
    .where(
      and(
        search,
        input.status === 'all' ? undefined : sql`${category} = ${input.status}`,
        cursor
          ? or(
              sql`${complaints.createdAt} < ${cursor.at}::timestamptz`,
              and(
                sql`${complaints.createdAt} = ${cursor.at}::timestamptz`,
                lt(complaints.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(complaints.createdAt), desc(complaints.id))
    .limit(input.limit + 1);
  const items = rows.slice(0, input.limit);
  const last = items.at(-1);
  return {
    items: items.map((item) => ({
      id: item.id,
      customerName: item.customerName,
      orderNumber: item.orderNumber,
      preview: item.preview,
      status: item.status,
      amount: item.amount,
      currency: item.currency,
      refundStatus: item.refundStatus,
      createdAt: item.createdAt,
    })),
    counts,
    nextCursor:
      rows.length > input.limit && last
        ? Buffer.from(
            JSON.stringify({ at: last.cursorAt, id: last.id }),
          ).toString('base64url')
        : null,
  };
}
export async function complaintDetail(
  id: string,
  role: 'admin' | 'viewer' = 'viewer',
) {
  const directory = await staffDirectory(db);
  const [row] = await db
    .select({ complaint: complaints, customer: customers })
    .from(complaints)
    .innerJoin(customers, eq(customers.id, complaints.customerId))
    .where(eq(complaints.id, id));
  if (!row)
    throw new ApiError(404, 'NOT_FOUND', 'The complaint was not found.');
  const [run] = await db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.complaintId, id))
    .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
    .limit(1);
  const [refund] = await db
    .select()
    .from(refunds)
    .where(eq(refunds.complaintId, id))
    .orderBy(desc(refunds.createdAt), desc(refunds.id))
    .limit(1);
  const [order] = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.customerId, row.customer.id),
        refund
          ? eq(orders.id, refund.orderId)
          : eq(orders.orderNumber, row.complaint.orderNumberMentioned ?? ''),
      ),
    )
    .limit(1);
  const paymentEvents = refund
    ? await db
        .select({ action: auditLog.action, createdAt: auditLog.createdAt })
        .from(auditLog)
        .where(
          and(
            eq(auditLog.entityType, 'refund'),
            eq(auditLog.entityId, refund.id),
          ),
        )
        .orderBy(auditLog.createdAt, auditLog.id)
    : [];
  const history = caseHistory(refund, paymentEvents, directory);
  const parsed = z.array(savedStep).safeParse(run?.steps ?? []);
  const steps = (parsed.success ? parsed.data : []).map((step) => ({
    n: step.n,
    ...describeStep(step),
    ...(role === 'admin'
      ? {
          raw: { tool: step.tool, args: step.args, result: step.result },
          ...(step.by === 'agent' &&
          step.tool === 'escalate_to_human' &&
          typeof step.args === 'object' &&
          step.args !== null &&
          'reason' in step.args &&
          typeof step.args.reason === 'string'
            ? { agentNote: step.args.reason }
            : {}),
        }
      : {}),
  }));
  const notifications = await db
    .select({
      id: emails.id,
      kind: emails.kind,
      subject: emails.subject,
      body: emails.body,
      html: emails.html,
      capturedAt: emails.capturedAt,
      status: emails.status,
      toEmail: emails.toEmail,
      attempts: emails.attempts,
      lastErrorCode: emails.lastErrorCode,
      sentAt: emails.sentAt,
      createdAt: emails.createdAt,
      dedupeKey: emails.dedupeKey,
    })
    .from(emails)
    .where(eq(emails.complaintId, id))
    .orderBy(desc(emails.createdAt), desc(emails.id));
  const [slack] = await db
    .select({
      kind: slackNotifications.kind,
      status: slackNotifications.status,
      sentAt: slackNotifications.sentAt,
      createdAt: slackNotifications.createdAt,
    })
    .from(slackNotifications)
    .innerJoin(refunds, eq(refunds.id, slackNotifications.refundId))
    .where(eq(refunds.complaintId, id))
    .orderBy(desc(slackNotifications.createdAt), desc(slackNotifications.id))
    .limit(1);
  const response = {
    history,
    slack: {
      configured: Boolean(config.SLACK_WEBHOOK_URL),
      notification: slack ?? null,
    },
    emails: notifications.map(({ dedupeKey, ...email }) => ({
      ...email,
      subject: role === 'admin' ? email.subject : hideAddresses(email.subject),
      body: role === 'admin' ? email.body : hideAddresses(email.body),
      html:
        email.html === null || role === 'admin'
          ? email.html
          : hideAddresses(email.html),
      recipientRole: email.kind === 'approval_needed' ? 'Approver' : 'Customer',
      toEmail:
        role !== 'admin'
          ? email.kind === 'approval_needed'
            ? 'Approver'
            : 'Customer'
          : email.kind === 'approval_needed'
            ? (staffName(email.toEmail, directory) ?? 'Admin')
            : email.toEmail,
      isLatestReply: run !== undefined && dedupeKey === `agent-reply:${run.id}`,
    })),
    complaint: {
      id,
      body:
        role === 'admin'
          ? row.complaint.body
          : hideAddresses(row.complaint.body),
      createdAt: row.complaint.createdAt,
      orderNumber: row.complaint.orderNumberMentioned,
    },
    customer: {
      name: row.customer.name,
      email: role === 'admin' ? row.customer.email : '',
    },
    order: order
      ? {
          number: order.orderNumber,
          currency: order.currency,
          paid: order.amountTotal,
          refunded: order.amountRefunded,
          refundedBefore: Math.max(
            0,
            order.amountRefunded -
              (refund && !['failed', 'rejected'].includes(refund.status)
                ? refund.amount
                : 0),
          ),
          reserved:
            refund &&
            [
              'requested',
              'pending_approval',
              'approved',
              'processing',
            ].includes(refund.status)
              ? refund.amount
              : 0,
          left: order.amountTotal - order.amountRefunded,
        }
      : null,
    refund: refund
      ? {
          id: refund.id,
          amount: refund.amount,
          currency: refund.currency,
          status: refund.status,
          approvedBy: staffName(refund.approvedBy, directory),
          approvedAt: refund.approvedAt,
          rejectedBy: staffName(refund.rejectedBy, directory),
          rejectedAt: refund.rejectedAt,
          reason: plainRefundReason(refund.reason),
        }
      : null,
    latestRun: run
      ? {
          id: run.id,
          model: run.model,
          provider: run.provider,
          costMicroUsd: run.costMicroUsd,
          outcome: run.outcome,
          reply:
            role === 'admin' || run.finalReply === null
              ? run.finalReply
              : hideAddresses(run.finalReply),
          facts: run.facts,
          inputTokens: run.inputTokens,
          outputTokens: run.outputTokens,
          latencyMs: run.latencyMs,
          createdAt: run.createdAt,
        }
      : null,
    steps,
  };
  return role === 'admin' ? response : withoutEmailAddresses(response);
}
