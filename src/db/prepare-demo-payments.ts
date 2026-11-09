import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { config } from '../config/env.js';
import { stripe } from '../lib/stripe.js';
import { db } from './client.js';
import { orders, refunds } from './schema.js';

// Each preparation needs fresh test payments: reusing a previously paid demo
// payment would leave Stripe's balance exhausted even after resetting the DB.
export async function prepareDemoPayments(): Promise<void> {
  if (config.NODE_ENV === 'production')
    throw new Error('Refusing to prepare demo payments in production.');
  const runId = randomUUID();
  const rows = await db.select().from(orders).orderBy(orders.orderNumber);
  for (const order of rows) {
    const payment = await stripe.paymentIntents.create(
      {
        amount: order.amountTotal,
        currency: order.currency,
        payment_method: 'pm_card_visa',
        confirm: true,
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
        description: `Demo order ${order.orderNumber}`,
        metadata: {
          order_id: order.id,
          order_number: order.orderNumber,
          source: 'dispatch-demo',
        },
      },
      { idempotencyKey: `dispatch-demo-payment-${runId}-${order.id}` },
    );
    if (
      payment.livemode ||
      payment.status !== 'succeeded' ||
      payment.amount !== order.amountTotal ||
      payment.currency !== order.currency
    )
      throw new Error('The demo test payment did not match the order.');
    await db
      .update(orders)
      .set({ stripePaymentIntentId: payment.id })
      .where(eq(orders.id, order.id));
    const existing = await db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, order.id));
    for (const refund of existing) {
      if (refund.status !== 'succeeded') continue;
      const key = `dispatch-demo-refund-${runId}-${refund.id}`;
      const paid = await stripe.refunds.create(
        {
          payment_intent: payment.id,
          amount: refund.amount,
          metadata: {
            refund_id: refund.id,
            order_number: order.orderNumber,
            source: 'dispatch-demo',
          },
        },
        { idempotencyKey: key },
      );
      if (
        paid.status !== 'succeeded' ||
        paid.amount !== refund.amount ||
        paid.currency !== refund.currency
      )
        throw new Error(
          'The demo test refund did not match the seeded refund.',
        );
      await db
        .update(refunds)
        .set({ stripeRefundId: paid.id, idempotencyKey: key })
        .where(eq(refunds.id, refund.id));
    }
  }
}
