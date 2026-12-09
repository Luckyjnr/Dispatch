import { staffDirectory, staffName } from '../auth/staff.js';
import { demoCreatedAt } from '../db/demo-dates.js';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  agentRuns,
  customers,
  orders,
  refunds,
  slackNotifications,
} from '../db/schema.js';
import { config } from '../config/env.js';
import {
  refundMessage,
  type SlackKind,
  type SlackMessage,
} from './messages.js';
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function enqueueSlack(
  tx: Transaction,
  input: {
    dedupeKey: string;
    kind: SlackKind;
    refundId: string;
    payload: SlackMessage;
  },
): Promise<number> {
  const rows = await tx
    .insert(slackNotifications)
    .values({ ...input, createdAt: demoCreatedAt() })
    .onConflictDoNothing({ target: slackNotifications.dedupeKey })
    .returning({ id: slackNotifications.id });
  return rows.length;
}
export async function currentRefundMessage(
  reader: Pick<typeof db, 'select'>,
  refundId: string,
  kind: SlackKind,
): Promise<SlackMessage> {
  const [row] = await reader
    .select({
      refund: refunds,
      customerName: customers.name,
      orderNumber: orders.orderNumber,
      summary: sql<
        string | null
      >`(select ${agentRuns.facts}->>'summary' from ${agentRuns} where ${agentRuns.complaintId} = ${refunds.complaintId} order by ${agentRuns.createdAt} desc, ${agentRuns.id} desc limit 1)`,
      issue: sql<
        string | null
      >`(select ${agentRuns.facts}->>'issue' from ${agentRuns} where ${agentRuns.complaintId} = ${refunds.complaintId} order by ${agentRuns.createdAt} desc, ${agentRuns.id} desc limit 1)`,
    })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(refunds.id, refundId));
  if (!row)
    throw new Error('The refund for the Slack notification was not found.');
  const directory = await staffDirectory(reader);
  return refundMessage(
    kind,
    {
      ...row.refund,
      approvedBy: staffName(row.refund.approvedBy, directory),
      rejectedBy: staffName(row.refund.rejectedBy, directory),
      customerName: row.customerName,
      orderNumber: row.orderNumber,
      problem: row.issue ?? row.refund.reason,
      summary: row.summary,
    },
    config.WEB_ORIGIN,
  );
}
export async function enqueueRefundSlack(
  tx: Transaction,
  refundId: string,
  kind: SlackKind,
): Promise<number> {
  return enqueueSlack(tx, {
    refundId,
    kind,
    dedupeKey: `${kind.replaceAll('_', '-')}:${refundId}`,
    payload: await currentRefundMessage(tx, refundId, kind),
  });
}
