export type RefundErrorCode =
  | 'EARLIER_REFUND_FAILED'
  | 'INVALID_STATUS'
  | 'ORDER_NOT_FOUND'
  | 'NO_PAYMENT'
  | 'INVALID_AMOUNT'
  | 'EXCEEDS_BALANCE'
  | 'ALREADY_REFUNDED';

const messages: Record<RefundErrorCode, string> = {
  EARLIER_REFUND_FAILED:
    'An earlier refund on this order failed; a person should check it first.',
  INVALID_STATUS:
    'The refund is not in the required status. Check its current status before trying this action.',
  ORDER_NOT_FOUND:
    'The order was not found. Check the order identifier before requesting a refund.',
  NO_PAYMENT:
    'The order has no payment. Link a payment before requesting a refund.',
  INVALID_AMOUNT: 'The refund amount must be a safe positive integer in cents.',
  EXCEEDS_BALANCE:
    'The refund amount exceeds the remaining order balance. Request an amount within the balance.',
  ALREADY_REFUNDED:
    'The order already has an active or succeeded refund. Check the existing refund instead of requesting another.',
};

export class RefundError extends Error {
  constructor(public readonly code: RefundErrorCode) {
    super(messages[code]);
    this.name = 'RefundError';
  }
}
