import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { refunds } from '../db/schema.js';
import { enqueueRefundSlack } from './outbox.js';

export async function backfillSlackApprovals(): Promise<number> {
  return db.transaction(async (tx) => {
    const waiting = await tx
      .select({ id: refunds.id })
      .from(refunds)
      .where(eq(refunds.status, 'pending_approval'))
      .orderBy(refunds.createdAt, refunds.id)
      .for('update');
    let count = 0;
    for (const refund of waiting)
      count += await enqueueRefundSlack(tx, refund.id, 'approval_needed');
    return count;
  });
}
