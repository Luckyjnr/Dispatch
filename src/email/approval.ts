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
import { problemLabel } from '../../shared/problem-labels.js';
import { money } from '../api/money.js';
import { enqueueEmail } from './outbox.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Facts = Pick<ComplaintFacts, 'issue' | 'summary'>;
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character] ?? character,
  );
}
function plain(value: string): string {
  return value
    .replace(/\S+@\S+\.\S+/g, '[email omitted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}
export function approvalEmail(
  input: {
    firstName: string;
    reviewerName?: string;
    orderNumber: string;
    amount: number;
    problem: string;
    summary: string;
    complaintId: string;
  },
  origin: string,
) {
  const amount = money(input.amount);
  const order = plain(input.orderNumber);
  const lines = [
    `Reviewer: ${plain(input.reviewerName ?? 'Admin')}`,
    `Customer: ${plain(input.firstName)}`,
    `Order: ${order}`,
    `Amount: ${amount}`,
    `Problem: ${problemLabel(input.problem)}`,
    `Summary: ${plain(input.summary)}`,
  ];
  const link = new URL(
    `/inbox/${encodeURIComponent(input.complaintId)}`,
    origin,
  ).href;
  return {
    subject: `${amount} refund needs your approval (${order})`,
    body: `${lines.join('\n')}\n\nReview and approve: ${link}\n\nSign in and review the case before approving or rejecting. Opening this link does not approve a refund.`,
    html: `<div>${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 18px;background:#111111;color:#ffffff;text-decoration:none;border-radius:8px">Review and approve</a></p><p>Sign in and review the case before approving or rejecting. Opening this link does not approve a refund.</p></div>`,
  };
}
export async function enqueueApprovalEmails(
  tx: Transaction,
  refund: typeof refunds.$inferSelect,
  facts?: Facts,
): Promise<void> {
  if (refund.status !== 'pending_approval' || !refund.complaintId) return;
  const [row] = await tx
    .select({ name: customers.name, orderNumber: orders.orderNumber })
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
