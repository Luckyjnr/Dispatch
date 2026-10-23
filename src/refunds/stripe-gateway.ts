import Stripe from 'stripe';
import { stripe } from '../lib/stripe.js';
import { RefundDeclinedError, type RefundGateway } from './gateway.js';

function mapRefund(refund: Stripe.Refund): {
  id: string;
  status: 'succeeded' | 'pending' | 'failed';
} {
  switch (refund.status) {
    case 'succeeded':
      return { id: refund.id, status: 'succeeded' };
    case 'failed':
    case 'canceled':
      return { id: refund.id, status: 'failed' };
    case 'pending':
    case 'requires_action':
    case null:
    default:
      return { id: refund.id, status: 'pending' };
  }
}

export class StripeRefundGateway implements RefundGateway {
  async createRefund(input: Parameters<RefundGateway['createRefund']>[0]) {
    try {
      return mapRefund(
        await stripe.refunds.create(
          {
            payment_intent: input.paymentIntentId,
            amount: input.amount,
            metadata: {
              refund_id: input.refundId,
              order_number: input.orderNumber,
              source: 'dispatch',
            },
          },
          { idempotencyKey: input.idempotencyKey },
        ),
      );
    } catch (err) {
      if (
        err instanceof Stripe.errors.StripeCardError ||
        err instanceof Stripe.errors.StripeInvalidRequestError
      ) {
        throw new RefundDeclinedError(
          'Stripe declined the refund. Check the payment and refund details.',
        );
      }
      throw err;
    }
  }

  async findRefund(paymentIntentId: string, refundId: string) {
    for await (const refund of stripe.refunds.list({
      payment_intent: paymentIntentId,
      limit: 100,
    })) {
      if (refund.metadata?.refund_id === refundId) return mapRefund(refund);
    }
    return null;
  }
}

export const stripeGateway = new StripeRefundGateway();
