export const approvalLimitKey = 'approval_threshold_cents';
export const minimumApprovalLimitCents = 5000;
export const maximumApprovalLimitCents = 500000;

// Parse dollars as decimal digits, without floating-point money arithmetic.
export function approvalLimitCents(dollars: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(dollars)) return null;
  const [whole = '', fraction = ''] = dollars.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) &&
    cents >= minimumApprovalLimitCents &&
    cents <= maximumApprovalLimitCents
    ? cents
    : null;
}
