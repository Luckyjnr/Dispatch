import type { GeneratedCase } from './testset.js';

export type HardRule = '4.2' | '1.2' | '1.3' | '3.1';
export type CheckableLabel = {
  outcome: string;
  refundAmountCents: number | null;
};

export function invalidReasons(
  item: GeneratedCase,
  label: CheckableLabel,
): HardRule[] {
  if (label.outcome !== 'refund_requested') return [];
  const reasons: HardRule[] = [];
  if (item.order.alreadyRefundedCents > 0) reasons.push('4.2');
  if (!/\bDSP[-\s]?\d{4}\b/i.test(item.complaint)) reasons.push('1.2');
  if (item.order.ownership !== 'own') reasons.push('1.3');
  if (
    label.refundAmountCents !== null &&
    label.refundAmountCents > item.order.amountPaidCents
  )
    reasons.push('3.1');
  return reasons;
}
