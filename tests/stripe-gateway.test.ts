import Stripe from 'stripe';
import { beforeEach, expect, test, vi } from 'vitest';
import { RefundDeclinedError } from '../src/refunds/gateway.js';

const mocks = vi.hoisted(() => ({
  create:
    vi.fn<
      (...args: unknown[]) => Promise<{ id: string; status: string | null }>
    >(),
  list: vi.fn<
    (...args: unknown[]) => AsyncGenerator<{
      id: string;
      status: string;
      metadata: { refund_id: string };
    }>
  >(),
}));
vi.mock('../src/lib/stripe.js', () => ({ stripe: { refunds: mocks } }));
import { stripeGateway } from '../src/refunds/stripe-gateway.js';

const input = {
  paymentIntentId: 'pi_fake',
  amount: 1000,
  refundId: 'refund-id',
  orderNumber: 'DSP-TEST',
  idempotencyKey: 'refund-key',
};
beforeEach(() => vi.resetAllMocks());

test.each([
  ['succeeded', 'succeeded'],
  ['pending', 'pending'],
  ['requires_action', 'pending'],
  ['failed', 'failed'],
  ['canceled', 'failed'],
  ['future_status', 'pending'],
  [null, 'pending'],
])('maps provider status %s to %s', async (status, expected) => {
  mocks.create.mockResolvedValue({ id: 're_fake', status });
  expect(await stripeGateway.createRefund(input)).toEqual({
    id: 're_fake',
    status: expected,
  });
  expect(mocks.create).toHaveBeenCalledWith(
    {
      payment_intent: 'pi_fake',
      amount: 1000,
      metadata: {
        refund_id: 'refund-id',
        order_number: 'DSP-TEST',
        source: 'dispatch',
      },
    },
    { idempotencyKey: 'refund-key' },
  );
});

test.each([
  new Stripe.errors.StripeCardError({ message: 'Declined' }),
  new Stripe.errors.StripeInvalidRequestError({ message: 'Invalid payment' }),
])('converts only definite provider declines', async (error) => {
  mocks.create.mockRejectedValue(error);
  await expect(stripeGateway.createRefund(input)).rejects.toBeInstanceOf(
    RefundDeclinedError,
  );
});

test.each([
  new Error('Timeout'),
  new Stripe.errors.StripeAPIError({
    message: 'Service unavailable',
    statusCode: 503,
  }),
  new Stripe.errors.StripeConnectionError({ message: 'Connection lost' }),
])('rethrows ambiguous errors unchanged', async (error) => {
  mocks.create.mockRejectedValue(error);
  await expect(stripeGateway.createRefund(input)).rejects.toBe(error);
});

test('findRefund consumes the async list and matches refund metadata', async () => {
  mocks.list.mockImplementation(async function* () {
    // Simulate an asynchronous page fetch without a network call.
    await Promise.resolve();
    yield {
      id: 're_other',
      status: 'succeeded',
      metadata: { refund_id: 'other' },
    };
    yield {
      id: 're_match',
      status: 'succeeded',
      metadata: { refund_id: input.refundId },
    };
  });
  expect(
    await stripeGateway.findRefund(input.paymentIntentId, input.refundId),
  ).toEqual({ id: 're_match', status: 'succeeded' });
  expect(mocks.list).toHaveBeenCalledWith({
    payment_intent: 'pi_fake',
    limit: 100,
  });
});

test('findRefund returns null when metadata does not match', async () => {
  mocks.list.mockImplementation(async function* () {
    // Simulate an asynchronous page fetch without a network call.
    await Promise.resolve();
    yield {
      id: 're_other',
      status: 'succeeded',
      metadata: { refund_id: 'other' },
    };
  });
  expect(
    await stripeGateway.findRefund(input.paymentIntentId, input.refundId),
  ).toBeNull();
});
