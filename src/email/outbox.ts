import { config } from '../config/env.js';
import { refundEmail } from './templates.js';
import { demoCreatedAt } from '../db/demo-dates.js';
import type { db } from '../db/client.js';
import { emails, customers, orders } from '../db/schema.js';
import { eq } from 'drizzle-orm';
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type EmailInput = Pick<
  typeof emails.$inferInsert,
  | 'dedupeKey'
  | 'kind'
  | 'complaintId'
  | 'refundId'
  | 'toEmail'
  | 'subject'
  | 'body'
  | 'html'
>;
export async function enqueueEmail(
  tx: Transaction,
  input: EmailInput,
): Promise<void> {
  await tx
    .insert(emails)
    .values({ ...input, createdAt: demoCreatedAt() })
    .onConflictDoNothing({ target: emails.dedupeKey });
}
export async function enqueueRefundEmail(
  tx: Transaction,
  refund: {
    id: string;
    orderId: string;
    complaintId: string | null;
    amount: number;
    status: string;
  },
): Promise<void> {
  if (!['succeeded', 'rejected', 'failed'].includes(refund.status)) return;
  const [row] = await tx
    .select({ orderNumber: orders.orderNumber, toEmail: customers.email })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(orders.id, refund.orderId));
  if (!row) throw new Error('The refund email recipient was not found.');
  const kind =
    refund.status === 'succeeded'
      ? 'refund_paid'
      : refund.status === 'rejected'
        ? 'refund_rejected'
        : 'refund_failed';
  await enqueueEmail(tx, {
    kind,
    dedupeKey: `${kind.replaceAll('_', '-')}:${refund.id}`,
    complaintId: refund.complaintId,
    refundId: refund.id,
    toEmail: row.toEmail,
    ...refundEmail(
      {
        status: refund.status,
        amount: refund.amount,
        orderNumber: row.orderNumber,
      },
      config.WEB_ORIGIN,
    ),
  });
}
