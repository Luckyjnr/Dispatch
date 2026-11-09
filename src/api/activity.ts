import { z } from 'zod';
import { money } from './money.js';
import { plainRefundReason } from '../../shared/problem-labels.js';
const dataSchema = z.object({
  status: z.string().optional(),
  amount: z.number().int().optional(),
  approved_by: z.string().optional(),
  reason: z.string().optional(),
});
export const activityActions = [
  'refund.succeeded',
  'refund.requested',
  'refund.approved',
  'refund.rejected',
  'refund.failed',
  'complaint.escalated',
  'complaint.already_refunded',
  'agent.finished',
] as const;
export function describeActivity(row: {
  action: string;
  actor: string;
  data: unknown;
  name: string | null;
  amount: number | null;
  approvedBy?: string | null;
}) {
  const data = dataSchema.safeParse(row.data).data ?? {};
  const name = row.name ?? 'a customer';
  const amount = money(row.amount ?? data.amount ?? 0);
  switch (row.action) {
    case 'refund.succeeded':
      return {
        kind: 'refunded' as const,
        message: `Refunded ${name} ${amount}.`,
      };
    case 'refund.requested':
      return data.status === 'pending_approval'
        ? {
            kind: 'waiting' as const,
            message: `${name}'s ${amount} refund is waiting for approval.`,
          }
        : null;
    case 'refund.approved': {
      if (row.actor !== 'human') return null;
      // Approvals store the authenticated person's email; use that identity
      // verbatim rather than inventing a name from its local part.
      const person = data.approved_by ?? row.approvedBy ?? 'A person';
      return {
        kind: 'approved' as const,
        message: `${person} approved ${name}'s ${amount} refund.`,
      };
    }
    case 'refund.rejected':
      return {
        kind: 'rejected' as const,
        message: `Rejected ${name}'s ${amount} refund.`,
      };
    case 'refund.failed':
      return {
        kind: 'failed' as const,
        message: `${name}'s ${amount} refund payment failed.`,
      };
    case 'complaint.escalated': {
      const reason = data.reason ? plainEscalationReason(data.reason) : null;
      return {
        kind: 'escalated' as const,
        message: `Passed ${name}'s complaint to a person${reason ? `: ${reason.replace(/[.!?]+$/, '')}` : ''}.`,
      };
    }
    case 'complaint.already_refunded':
      return {
        kind: 'no_refund' as const,
        message: `${name}'s order was already refunded.`,
      };
    case 'agent.finished':
      return data.status === 'no_refund'
        ? {
            kind: 'no_refund' as const,
            message: `${name}'s order was already refunded.`,
          }
        : null;
    default:
      return null;
  }
}
function plainEscalationReason(reason: string) {
  const codes: Record<string, string> = {
    ORDER_NOT_FOUND: 'No matching order was found for this customer',
    NO_PAYMENT: 'The order has no linked payment',
    EXCEEDS_BALANCE: 'The requested amount exceeds the remaining balance',
    ALREADY_REFUNDED: 'The order already has a refund',
    INVALID_AMOUNT: 'The requested amount was invalid',
    TOOL_FAILED: 'The complaint needs review',
    'Suspicious message (possible prompt injection)':
      'The message tried to instruct the agent',
  };
  if (codes[reason]) return codes[reason];
  return plainRefundReason(reason).replace(
    /\b[A-Z]{2,}(?:_[A-Z]+)+\b/g,
    (value) => codes[value] ?? 'the complaint needs review',
  );
}
