import {
  RefundDeclinedError,
  type RefundGateway,
} from '../../src/refunds/gateway.js';

type Result = Awaited<ReturnType<RefundGateway['createRefund']>>;
export class FakeGateway implements RefundGateway {
  readonly refunds = new Map<string, Result>();
  private readonly byRefundId = new Map<
    string,
    { paymentIntentId: string; result: Result }
  >();
  readonly keys: string[] = [];
  creates = 0;
  calls = 0;
  finds = 0;
  mode: 'succeed' | 'decline' | 'timeout' | 'pay_then_lose_reply' = 'succeed';

  createRefund(
    input: Parameters<RefundGateway['createRefund']>[0],
  ): Promise<Result> {
    this.calls += 1;
    this.keys.push(input.idempotencyKey);
    const existing = this.refunds.get(input.idempotencyKey);
    if (existing) return Promise.resolve(existing);
    if (this.mode === 'decline')
      return Promise.reject(new RefundDeclinedError());
    if (this.mode === 'timeout')
      return Promise.reject(new Error('Network timeout'));
    this.creates += 1;
    const result: Result = {
      id: `re_fake_${String(this.creates)}`,
      status: 'succeeded',
    };
    this.refunds.set(input.idempotencyKey, result);
    this.byRefundId.set(input.refundId, {
      paymentIntentId: input.paymentIntentId,
      result,
    });
    if (this.mode === 'pay_then_lose_reply')
      return Promise.reject(new Error('Reply lost after payout'));
    return Promise.resolve(result);
  }

  findRefund(
    paymentIntentId: string,
    refundId: string,
  ): Promise<Result | null> {
    this.finds += 1;
    const found = this.byRefundId.get(refundId);
    return Promise.resolve(
      found?.paymentIntentId === paymentIntentId ? found.result : null,
    );
  }
}
