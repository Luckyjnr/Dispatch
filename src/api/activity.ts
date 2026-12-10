import { z } from 'zod';
import { money } from './money.js';
import { escalationReason } from '../agent/escalation-reasons.js';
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
      const person =
        row.approvedBy && !row.approvedBy.includes('@')
          ? row.approvedBy
          : 'A team member';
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
      const reason = escalationReason(data.reason);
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
