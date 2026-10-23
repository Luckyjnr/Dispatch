import { randomUUID } from 'node:crypto';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import { config } from '../config/env.js';
import { db } from '../db/client.js';
import { auditLog, orders, refunds } from '../db/schema.js';
import { RefundError } from './errors.js';

function isLiveRefundConflict(error: unknown): boolean {
  // Drizzle wraps node-postgres errors; also accept a direct PostgreSQL error.
  if (typeof error !== 'object' || error === null) return false;
  if (
    'code' in error &&
    error.code === '23505' &&
    'constraint' in error &&
    error.constraint === 'refunds_one_live_per_order'
  )
    return true;
  return (
    'cause' in error &&
    typeof error.cause === 'object' &&
    error.cause !== null &&
    'code' in error.cause &&
    error.cause.code === '23505' &&
    'constraint' in error.cause &&
    error.cause.constraint === 'refunds_one_live_per_order'
  );
}

export async function requestRefund(input: {
  orderId: string;
  amount: number;
  reason: string;
  decidedBy: 'agent' | 'human' | 'system';
  complaintId?: string;
}): Promise<typeof refunds.$inferSelect> {
  try {
    return await db.transaction(async (tx) => {
      if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
        throw new RefundError('INVALID_AMOUNT');
      }
      const [order] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, input.orderId))
        .for('update');
      if (!order) throw new RefundError('ORDER_NOT_FOUND');
      if (!order.stripePaymentIntentId) throw new RefundError('NO_PAYMENT');

      const [existing] = await tx
        .select({ id: refunds.id })
        .from(refunds)
        .where(
          and(
            eq(refunds.orderId, order.id),
            notInArray(refunds.status, ['failed', 'rejected']),
          ),
        )
        .limit(1);
      if (existing) throw new RefundError('ALREADY_REFUNDED');
      if (input.amount > order.amountTotal - order.amountRefunded) {
        throw new RefundError('EXCEEDS_BALANCE');
      }

      const id = randomUUID();
      const status =
        input.amount > config.APPROVAL_THRESHOLD_CENTS
          ? 'pending_approval'
          : 'approved';
      const [refund] = await tx
        .insert(refunds)
        .values({
          id,
          orderId: order.id,
          complaintId: input.complaintId,
          amount: input.amount,
          currency: order.currency,
          reason: input.reason,
          status,
          decidedBy: input.decidedBy,
          idempotencyKey: `refund-${id}`,
        })
        .returning();
      if (!refund) throw new Error('The inserted refund row was not returned');
      await tx
        .update(orders)
        .set({
          amountRefunded: sql`${orders.amountRefunded} + ${input.amount}`,
        })
        .where(eq(orders.id, order.id));
      await tx.insert(auditLog).values({
        entityType: 'refund',
        entityId: id,
        action: 'refund.requested',
        actor: input.decidedBy,
        data: {
          amount: input.amount,
          currency: order.currency,
          order_number: order.orderNumber,
          status,
          reason: input.reason,
        },
      });
      return refund;
    });
  } catch (err) {
    if (isLiveRefundConflict(err)) throw new RefundError('ALREADY_REFUNDED');
    throw err;
  }
}
