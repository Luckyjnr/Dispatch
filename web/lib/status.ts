export const statuses = {
  pending_approval: { label: 'Waiting for approval', colour: 'action' },
  approved: { label: 'Approved', colour: 'neutral' },
  processing: { label: 'Paying', colour: 'neutral' },
  succeeded: { label: 'Paid', colour: 'positive' },
  failed: { label: 'Payment failed', colour: 'negative' },
  rejected: { label: 'Rejected', colour: 'neutral' },
  escalated: { label: 'Passed to a person', colour: 'action' },
  no_refund: { label: 'Already refunded', colour: 'neutral' },
  not_a_refund: { label: 'Not a refund', colour: 'neutral' },
  requested: { label: 'Refund requested', colour: 'neutral' },
  refund_requested: { label: 'Refund requested', colour: 'neutral' },
  new: { label: 'Not handled yet', colour: 'neutral' },
} as const;
export function statusInfo(value: string | null | undefined) {
  return value && Object.hasOwn(statuses, value)
    ? statuses[value as keyof typeof statuses]
    : statuses.new;
}
export const inboxTabs = {
  all: 'All',
  waiting: statuses.pending_approval.label,
  human: statuses.escalated.label,
  refunded: 'Refunds',
  already: statuses.no_refund.label,
  other: statuses.not_a_refund.label,
  unhandled: statuses.new.label,
};

export function inboxStatusInfo(
  category: string,
  refundStatus?: string | null,
) {
  const fallback: Record<string, string> = {
    waiting: 'pending_approval',
    human: 'escalated',
    already: 'no_refund',
    other: 'not_a_refund',
    refunded: 'refund_requested',
    unhandled: 'new',
  };
  return statusInfo(refundStatus ?? fallback[category]);
}
export function activityStatusInfo(kind: string) {
  const values: Record<string, string> = {
    refunded: 'succeeded',
    approved: 'approved',
    rejected: 'rejected',
    failed: 'failed',
    waiting: 'pending_approval',
    escalated: 'escalated',
    no_refund: 'no_refund',
  };
  return statusInfo(values[kind]);
}
