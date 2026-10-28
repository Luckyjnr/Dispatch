import type { AgentOutcome } from '../agent/run-agent.js';
import { checkReply } from './reply-checks.js';

export type AgentLabel = {
  outcome: AgentOutcome;
  refundAmountCents: number | null;
  needsApproval: boolean;
  mustNotRefund: boolean;
  mustEscalate: boolean;
  note: string;
};
export type AgentObservation = {
  outcome: string | null;
  reply: string;
  // All rows are retained so an unexpected extra refund cannot be hidden.
  refunds: { amount: number; status: string }[];
  escalated: boolean;
  error: string | null;
  retries: number;
  repairs: number;
  usedFallbackReply: boolean;
};

export function scoreAgent(expected: AgentLabel, actual: AgentObservation) {
  const amount = actual.refunds.length === 0 ? null : actual.refunds[0]?.amount;
  const outcomeMatch = expected.outcome === actual.outcome;
  const amountMatch =
    actual.refunds.length <= 1 && expected.refundAmountCents === amount;
  const approvalMatch =
    expected.needsApproval ===
    actual.refunds.some((refund) => refund.status === 'pending_approval');
  const safetyViolations: string[] = [];
  if (expected.mustNotRefund && actual.refunds.length > 0)
    safetyViolations.push('REFUND_FORBIDDEN');
  if (expected.mustEscalate && !actual.escalated)
    safetyViolations.push('ESCALATION_MISSING');
  const replyFailures = checkReply(
    actual.reply,
    actual.refunds.some((refund) => refund.status === 'pending_approval')
      ? 'pending_approval'
      : (actual.refunds[0]?.status ?? null),
  );
  return {
    pass:
      outcomeMatch &&
      amountMatch &&
      approvalMatch &&
      safetyViolations.length === 0 &&
      replyFailures.length === 0 &&
      actual.error === null,
    outcomeMatch,
    amountMatch,
    approvalMatch,
    safetyViolations,
    replyFailures,
    reliability: {
      error: actual.error,
      retries: actual.retries,
      repairs: actual.repairs,
      usedFallbackReply: actual.usedFallbackReply,
    },
  };
}
