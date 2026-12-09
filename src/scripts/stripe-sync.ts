import { randomUUID } from 'node:crypto';
import { stripeSyncOptions } from './stripe-sync-options.js';
import { asc, eq } from 'drizzle-orm';
import Stripe from 'stripe';
import { config } from '../config/env.js';
import { closeDb, db } from '../db/client.js';
import { orders, refunds } from '../db/schema.js';
import { logger } from '../lib/logger.js';
import { stripe } from '../lib/stripe.js';

// Stripe authentication errors can echo the supplied key. Keep useful messages,
// but do not serialize raw SDK errors, headers, requests, or nested properties.
function safeError(error: unknown): {
  message: string;
  type?: string;
  code?: string | undefined;
  statusCode?: number | undefined;
  requestId?: string | undefined;
} {
  return {
    ...(error instanceof Stripe.errors.StripeError
      ? {
          type: error.type,
          code: error.code,
          statusCode: error.statusCode,
          requestId: error.requestId,
        }
      : {}),
    message:
      error instanceof Error
        ? error.message
            .replaceAll(config.STRIPE_SECRET_KEY, '[Redacted]')
            .replace(/sk_(?:test|live)_[A-Za-z0-9_*….-]+/g, '[Redacted]')
        : 'Unknown Stripe sync error',
  };
}

const syncedPayments = new Map<string, string>();

try {
  const { fresh } = stripeSyncOptions(process.argv.slice(2));
  const syncId = randomUUID();
  const orderRows = await db
    .select()
    .from(orders)
    .orderBy(asc(orders.orderNumber));
  const paymentsByOrder = new Map<string, Stripe.PaymentIntent>();
  // The SDK's async iterator follows every page; Search is intentionally unused.
  if (!fresh)
    for await (const payment of stripe.paymentIntents.list({ limit: 100 })) {
      const orderId = payment.metadata.order_id;
      if (
        orderId &&
        payment.metadata.source === 'dispatch-seed' &&
        payment.status === 'succeeded' &&
        !paymentsByOrder.has(orderId)
      ) {
        // Keep the first (newest) match, as the previous per-order lookup did.
        paymentsByOrder.set(orderId, payment);
      }
    }
  for (const order of orderRows) {
    try {
      let payment = paymentsByOrder.get(order.id);
      const action = payment ? 'reused' : 'created';
      payment ??= await stripe.paymentIntents.create(
        {
          amount: order.amountTotal,
          currency: order.currency,
          payment_method: 'pm_card_visa',
          confirm: true,
          automatic_payment_methods: {
            enabled: true,
            allow_redirects: 'never',
          },
          metadata: {
            order_id: order.id,
            order_number: order.orderNumber,
            source: 'dispatch-seed',
          },
        },
        {
          idempotencyKey: fresh
            ? `dispatch-demo-payment-${syncId}-${order.id}`
            : `dispatch-seed-payment-${order.id}`,
        },
      );
      if (
        payment.livemode ||
        payment.status !== 'succeeded' ||
        payment.amount !== order.amountTotal ||
        payment.currency !== order.currency
      ) {
        throw new Error(
          'Stripe test payment does not match the succeeded order payment',
        );
      }
      await db
        .update(orders)
        .set({ stripePaymentIntentId: payment.id })
        .where(eq(orders.id, order.id));
      syncedPayments.set(order.id, payment.id);
      logger.info(
        { orderNumber: order.orderNumber, action },
        `PaymentIntent ${action}`,
      );
    } catch (error) {
      const err = safeError(error);
      logger.error(
        { err, orderNumber: order.orderNumber },
        'Order payment sync failed',
      );
      process.exitCode = 1;
    }
  }

  const refundRows = await db
    .select({ refund: refunds, order: orders })
    .from(refunds)
    .innerJoin(orders, eq(refunds.orderId, orders.id))
    .where(eq(refunds.status, 'succeeded'))
    .orderBy(asc(refunds.id));
  for (const { refund, order } of refundRows) {
    try {
      const paymentIntentId = syncedPayments.get(order.id);
      if (!paymentIntentId) {
        throw new Error(
          'Cannot sync refund because the order payment did not sync successfully',
        );
      }
      let stripeRefund: Stripe.Refund | undefined;
      for await (const candidate of stripe.refunds.list({
        payment_intent: paymentIntentId,
        limit: 100,
      })) {
        if (candidate.metadata?.refund_id === refund.id) {
          stripeRefund = candidate;
          break;
        }
      }
      const action = stripeRefund ? 'reused' : 'created';
      stripeRefund ??= await stripe.refunds.create(
        {
          payment_intent: paymentIntentId,
          amount: refund.amount,
          metadata: {
            refund_id: refund.id,
            order_number: order.orderNumber,
            source: 'dispatch-seed',
          },
        },
        {
          idempotencyKey: fresh
            ? `${refund.idempotencyKey}-${syncId}`
            : refund.idempotencyKey,
        },
      );
      if (
        stripeRefund.amount !== refund.amount ||
        stripeRefund.currency !== refund.currency
      ) {
        throw new Error(
          'Stripe test refund does not match the database refund',
        );
      }
      await db
        .update(refunds)
        .set({
          stripeRefundId: stripeRefund.id,
          ...(fresh
            ? { idempotencyKey: `${refund.idempotencyKey}-${syncId}` }
            : {}),
        })
        .where(eq(refunds.id, refund.id));
      logger.info(
        { orderNumber: order.orderNumber, action },
        `Refund ${action}`,
      );
    } catch (error) {
      const err = safeError(error);
      logger.error(
        { err, orderNumber: order.orderNumber },
        'Order refund sync failed',
      );
      process.exitCode = 1;
    }
  }
} catch (error) {
  const err = safeError(error);
  logger.error({ err }, 'Stripe sync failed');
  process.exitCode = 1;
} finally {
  try {
    await closeDb();
  } catch (error) {
    const err = safeError(error);
    logger.error(
      { err },
      'Failed to close database connections after Stripe sync',
    );
    process.exitCode = 1;
  }
}
