import { desc, eq } from 'drizzle-orm';
import { config } from '../config/env.js';
import type { db } from '../db/client.js';
import {
  agentRuns,
  customers,
  orders,
  users,
  type refunds,
} from '../db/schema.js';
import {
  complaintFactsSchema,
  type ComplaintFacts,
} from '../agent/complaint-facts.js';
import { enqueueEmail } from './outbox.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Facts = Pick<ComplaintFacts, 'issue' | 'summary'>;
export { approvalEmail } from './templates.js';
import { approvalEmail } from './templates.js';
export async function enqueueApprovalEmails(
  tx: Transaction,
  refund: typeof refunds.$inferSelect,
  facts?: Facts,
): Promise<void> {
  if (refund.status !== 'pending_approval' || !refund.complaintId) return;
  const [row] = await tx
    .select({
      name: customers.name,
      orderNumber: orders.orderNumber,
      currency: orders.currency,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(orders.id, refund.orderId));
  if (!row) throw new Error('The approval email order was not found.');
  if (!facts) {
    const [run] = await tx
      .select({ facts: agentRuns.facts })
      .from(agentRuns)
      .where(eq(agentRuns.complaintId, refund.complaintId))
      .orderBy(desc(agentRuns.createdAt), desc(agentRuns.id))
      .limit(1);
    const saved = complaintFactsSchema
      .pick({ issue: true, summary: true })
      .safeParse(run?.facts);
    if (saved.success) facts = saved.data;
  }
  const admins = await tx
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
    })
    .from(users)
    .where(eq(users.role, 'admin'));
  for (const admin of admins) {
    const message = approvalEmail(
      {
        reviewerName: admin.displayName,
        firstName: row.name?.trim().split(/\s+/)[0] ?? 'Customer',
        orderNumber: row.orderNumber,
        amount: refund.amount,
        currency: row.currency,
        createdAt: refund.createdAt,
        problem: facts?.issue ?? 'other',
        summary: facts?.summary ?? 'No agent summary is available.',
        complaintId: refund.complaintId,
      },
      config.WEB_ORIGIN,
    );
    await enqueueEmail(tx, {
      dedupeKey: `approval-email:${refund.id}:${admin.id}`,
      kind: 'approval_needed',
      complaintId: refund.complaintId,
      refundId: refund.id,
      toEmail: admin.email,
      ...message,
    });
  }
}
