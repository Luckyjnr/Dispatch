import { staffName } from '../auth/staff.js';

export type CaseEvent = {
  by: 'person' | 'payment';
  text: string;
  at: string;
  change: 'approved' | 'paid' | 'rejected' | 'marked as failed';
};
export function caseHistory(
  refund:
    | {
        status: string;
        approvedBy: string | null;
        approvedAt: Date | null;
        rejectedBy: string | null;
        rejectedAt: Date | null;
      }
    | undefined,
  payments: ReadonlyArray<{ action: string; createdAt: Date }>,
  directory: ReadonlyMap<string, string>,
): CaseEvent[] {
  if (!refund || ['requested', 'pending_approval'].includes(refund.status))
    return [];
  const events: CaseEvent[] = [];
  if (refund.approvedAt && refund.approvedBy)
    events.push({
      by: 'person',
      text: `Approved by ${staffName(refund.approvedBy, directory) ?? 'Team member'}`,
      at: refund.approvedAt.toISOString(),
      change: 'approved',
    });
  if (refund.rejectedAt && refund.rejectedBy)
    events.push({
      by: 'person',
      text: `Rejected by ${staffName(refund.rejectedBy, directory) ?? 'Team member'}`,
      at: refund.rejectedAt.toISOString(),
      change: 'rejected',
    });
  for (const payment of payments) {
    if (payment.action === 'refund.succeeded')
      events.push({
        by: 'payment',
        text: 'Paid through Stripe',
        at: payment.createdAt.toISOString(),
        change: 'paid',
      });
    if (payment.action === 'refund.failed')
      events.push({
        by: 'payment',
        text: 'Payment failed',
        at: payment.createdAt.toISOString(),
        change: 'marked as failed',
      });
  }
  return events.sort((a, b) => a.at.localeCompare(b.at));
}
