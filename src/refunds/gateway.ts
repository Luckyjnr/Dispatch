export interface RefundGateway {
  createRefund(input: {
    paymentIntentId: string;
    amount: number;
    refundId: string;
    orderNumber: string;
    idempotencyKey: string;
  }): Promise<{ id: string; status: 'succeeded' | 'pending' | 'failed' }>;
  findRefund(
    paymentIntentId: string,
    refundId: string,
  ): Promise<{
    id: string;
    status: 'succeeded' | 'pending' | 'failed';
  } | null>;
}

export class RefundDeclinedError extends Error {
  constructor(message = 'The payment provider declined the refund.') {
    super(message);
    this.name = 'RefundDeclinedError';
  }
}
