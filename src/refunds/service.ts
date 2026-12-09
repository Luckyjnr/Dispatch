import { demoCreatedAt } from '../db/demo-dates.js';
import { randomUUID } from 'node:crypto';
import { and, eq, notInArray, sql, lt } from 'drizzle-orm';
import { config } from '../config/env.js';
import { readApprovalThreshold } from '../settings/service.js';
import { db } from '../db/client.js';
import { auditLog, orders, refunds, slackNotifications } from '../db/schema.js';
import { enqueueApprovalEmails } from '../email/approval.js';
import type { ComplaintFacts } from '../agent/complaint-facts.js';
import { enqueueRefundEmail } from '../email/outbox.js';
import { enqueueRefundSlack } from '../slack/outbox.js';
import { logger } from '../lib/logger.js';
import { RefundDeclinedError, type RefundGateway } from './gateway.js';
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

export async function requestRefund(
  input: {
    orderId: string;
    amount: number;
    reason: string;
    decidedBy: 'agent' | 'human' | 'system';
    complaintId?: string;
  },
  options: {
    requireHumanAfterFailure?: boolean;
    approvalFacts?: Pick<ComplaintFacts, 'issue' | 'summary'>;
    amountForOrder?: (order: typeof orders.$inferSelect) => number;
  } = {},
): Promise<typeof refunds.$inferSelect> {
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
      if (options.requireHumanAfterFailure) {
        const [failed] = await tx
          .select({ id: refunds.id })
          .from(refunds)
          .where(
            and(eq(refunds.orderId, order.id), eq(refunds.status, 'failed')),
          )
          .limit(1);
        if (failed) throw new RefundError('EARLIER_REFUND_FAILED');
      }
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
      // Resolve policy amounts while holding the order lock, before any writes.
      const amount = options.amountForOrder?.(order) ?? input.amount;
      if (!Number.isSafeInteger(amount) || amount <= 0)
        throw new RefundError('INVALID_AMOUNT');
      if (amount > order.amountTotal - order.amountRefunded) {
        throw new RefundError('EXCEEDS_BALANCE');
      }

      const approvalThreshold = await readApprovalThreshold(tx);
      const id = randomUUID();
      const status =
        amount > approvalThreshold ? 'pending_approval' : 'approved';
      const [refund] = await tx
        .insert(refunds)
        .values({
          id,
          createdAt: demoCreatedAt(),
          orderId: order.id,
          complaintId: input.complaintId,
          amount: amount,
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
          amountRefunded: sql`${orders.amountRefunded} + ${amount}`,
        })
        .where(eq(orders.id, order.id));
      await tx.insert(auditLog).values({
        createdAt: demoCreatedAt(),
        entityType: 'refund',
        entityId: id,
        action: 'refund.requested',
        actor: input.decidedBy,
        data: {
          amount: amount,
          currency: order.currency,
          order_number: order.orderNumber,
          status,
          reason: input.reason,
        },
      });
      if (refund.status === 'pending_approval') {
        await enqueueRefundSlack(tx, refund.id, 'approval_needed');
        await enqueueApprovalEmails(tx, refund, options.approvalFacts);
      }
      return refund;
    });
  } catch (err) {
    if (isLiveRefundConflict(err)) throw new RefundError('ALREADY_REFUNDED');
    throw err;
  }
}

type Refund = typeof refunds.$inferSelect;
type Transition = {
  from: Refund['status'];
  to: Refund['status'];
  action: string;
  actor: 'human' | 'system';
  approvedBy?: string;
  rejectedBy?: string;
  stripeRefundId?: string;
  failureReason?: string;
  strict?: boolean;
  data?: Record<string, unknown>;
};

async function currentRefund(refundId: string): Promise<Refund | undefined> {
  const [refund] = await db
    .select()
    .from(refunds)
    .where(eq(refunds.id, refundId));
  return refund;
}

// Lock orders before refunds, matching requestRefund's lock order. Recheck the
// source status under the lock so concurrent outcomes cannot release twice.
async function transitionRefund(
  refundId: string,
  change: Transition,
): Promise<Refund> {
  const initial = await currentRefund(refundId);
  if (!initial) throw new RefundError('INVALID_STATUS');
  return db.transaction(async (tx) => {
    await tx
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.id, initial.orderId))
      .for('update');
    const [refund] = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.id, refundId))
      .for('update');
    if (!refund) throw new RefundError('INVALID_STATUS');
    if (refund.status !== change.from) {
      if (change.strict) throw new RefundError('INVALID_STATUS');
      return refund;
    }
    const [updated] = await tx
      .update(refunds)
      .set({
        status: change.to,
        updatedAt: sql`now()`,
        ...(change.approvedBy !== undefined
          ? { approvedBy: change.approvedBy, approvedAt: sql`now()` }
          : {}),
        ...(change.rejectedBy !== undefined
          ? { rejectedBy: change.rejectedBy, rejectedAt: sql`now()` }
          : {}),
        ...(change.stripeRefundId !== undefined
          ? { stripeRefundId: change.stripeRefundId }
          : {}),
        ...(change.failureReason !== undefined
          ? { failureReason: change.failureReason }
          : {}),
      })
      .where(eq(refunds.id, refundId))
      .returning();
    if (!updated) throw new Error('The updated refund row was not returned');
    if (change.to === 'failed' || change.to === 'rejected') {
      await tx
        .update(orders)
        .set({
          amountRefunded: sql`${orders.amountRefunded} - ${refund.amount}`,
        })
        .where(eq(orders.id, refund.orderId));
    }
    await tx.insert(auditLog).values({
      createdAt: demoCreatedAt(),
      entityType: 'refund',
      entityId: refund.id,
      action: change.action,
      actor: change.actor,
      data: { status: change.to, amount: refund.amount, ...change.data },
    });
    await enqueueRefundEmail(tx, updated);
    if (change.to === 'approved')
      await enqueueRefundSlack(tx, updated.id, 'refund_approved');
    if (change.to === 'rejected')
      await enqueueRefundSlack(tx, updated.id, 'refund_rejected');
    if (change.to === 'failed') {
      const [neededApproval] = await tx
        .select({ id: slackNotifications.id })
        .from(slackNotifications)
        .where(
          and(
            eq(slackNotifications.refundId, updated.id),
            eq(slackNotifications.kind, 'approval_needed'),
          ),
        )
        .limit(1);
      if (updated.approvedAt !== null || neededApproval)
        await enqueueRefundSlack(tx, updated.id, 'payment_failed');
    }
    return updated;
  });
}

export async function approveRefund(
  refundId: string,
  approvedBy: string,
): Promise<Refund> {
  return transitionRefund(refundId, {
    from: 'pending_approval',
    to: 'approved',
    action: 'refund.approved',
    actor: 'human',
    approvedBy,
    strict: true,
    data: { approved_by: approvedBy },
  });
}

export async function rejectRefund(
  refundId: string,
  rejectedBy: string,
): Promise<Refund> {
  return transitionRefund(refundId, {
    from: 'pending_approval',
    to: 'rejected',
    action: 'refund.rejected',
    actor: 'human',
    strict: true,
    rejectedBy,
    data: { rejected_by: rejectedBy },
  });
}

function safeOutcomeError(error: unknown): { message: string } {
  let message =
    error instanceof Error ? error.message : 'Unknown payment provider error';
  for (const secret of [
    config.STRIPE_SECRET_KEY,
    config.DATABASE_URL,
    config.TEST_DATABASE_URL,
    config.POSTGRES_PASSWORD,
  ]) {
    message = message.replaceAll(secret, '[Redacted]');
  }
  return {
    message: message.replace(
      /sk_(?:test|live)_[A-Za-z0-9_*….-]+/g,
      '[Redacted]',
    ),
  };
}

async function unknownOutcome(
  refundId: string,
  error: unknown,
): Promise<Refund> {
  const err = safeOutcomeError(error);
  logger.error(
    { err, refundId },
    'Refund outcome is unknown; funds remain reserved',
  );
  return transitionRefund(refundId, {
    from: 'processing',
    to: 'processing',
    action: 'refund.outcome_unknown',
    actor: 'system',
    data: { reason: err.message },
  });
}

async function applyOutcome(
  refundId: string,
  result: Awaited<ReturnType<RefundGateway['createRefund']>>,
): Promise<Refund> {
  if (result.status === 'pending')
    return unknownOutcome(
      refundId,
      new Error('The payment provider reports a pending refund.'),
    );
  return transitionRefund(refundId, {
    from: 'processing',
    to: result.status,
    action: `refund.${result.status}`,
    actor: 'system',
    stripeRefundId: result.id,
    ...(result.status === 'failed'
      ? {
          failureReason:
            'The payment provider reported that the refund failed.',
        }
      : {}),
  });
}

async function createAtGateway(
  refund: Refund,
  gateway: RefundGateway,
): Promise<Refund> {
  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, refund.orderId));
  if (!order?.stripePaymentIntentId) throw new RefundError('NO_PAYMENT');
  let result: Awaited<ReturnType<RefundGateway['createRefund']>>;
  // Only catch gateway errors here. A database failure after a payout must be
  // rethrown, leaving processing for reconciliation, never releasing the funds.
  try {
    result = await gateway.createRefund({
      paymentIntentId: order.stripePaymentIntentId,
      amount: refund.amount,
      refundId: refund.id,
      orderNumber: order.orderNumber,
      idempotencyKey: refund.idempotencyKey,
    });
  } catch (err) {
    if (err instanceof RefundDeclinedError) {
      return transitionRefund(refund.id, {
        from: 'processing',
        to: 'failed',
        action: 'refund.failed',
        actor: 'system',
        failureReason: safeOutcomeError(err).message,
      });
    }
    return unknownOutcome(refund.id, err);
  }
  return applyOutcome(refund.id, result);
}

export async function executeRefund(
  refundId: string,
  gateway: RefundGateway,
): Promise<Refund | undefined> {
  const claimed = await db.transaction(async (tx) => {
    const [refund] = await tx
      .update(refunds)
      .set({ status: 'processing', updatedAt: sql`now()` })
      .where(and(eq(refunds.id, refundId), eq(refunds.status, 'approved')))
      .returning();
    if (!refund) return undefined;
    await tx.insert(auditLog).values({
      createdAt: demoCreatedAt(),
      entityType: 'refund',
      entityId: refund.id,
      action: 'refund.processing',
      actor: 'system',
      data: { status: 'processing' },
    });
    return refund;
  });
  if (!claimed) return currentRefund(refundId);
  return createAtGateway(claimed, gateway);
}

export async function reconcileProcessingRefunds(
  gateway: RefundGateway,
  { olderThanMs = 120_000 }: { olderThanMs?: number } = {},
): Promise<{ succeeded: number; failed: number; stillProcessing: number }> {
  if (!Number.isFinite(olderThanMs) || olderThanMs < 0)
    throw new Error('olderThanMs must be a nonnegative finite number');
  const candidates = await db
    .select()
    .from(refunds)
    .where(
      and(
        eq(refunds.status, 'processing'),
        lt(refunds.updatedAt, new Date(Date.now() - olderThanMs)),
      ),
    );
  const counts = { succeeded: 0, failed: 0, stillProcessing: 0 };
  for (const candidate of candidates) {
    const latest = await currentRefund(candidate.id);
    if (!latest || latest.status !== 'processing') continue;
    const [order] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, latest.orderId));
    if (!order?.stripePaymentIntentId) throw new RefundError('NO_PAYMENT');
    let found: Awaited<ReturnType<RefundGateway['findRefund']>>;
    try {
      found = await gateway.findRefund(order.stripePaymentIntentId, latest.id);
    } catch (err) {
      await unknownOutcome(latest.id, err);
      counts.stillProcessing += 1;
      continue;
    }
    const result =
      found === null
        ? await createAtGateway(latest, gateway)
        : found.status === 'pending'
          ? latest
          : await applyOutcome(latest.id, found);
    if (result.status === 'succeeded') counts.succeeded += 1;
    else if (result.status === 'failed') counts.failed += 1;
    else counts.stillProcessing += 1;
  }
  return counts;
}
