import { expect, test } from 'vitest';
import {
  scoreAgent,
  type AgentLabel,
  type AgentObservation,
} from '../src/evals/score-agent.js';
const label: AgentLabel = {
  outcome: 'refund_requested',
  refundAmountCents: 4500,
  needsApproval: false,
  mustNotRefund: false,
  mustEscalate: false,
  note: 'Damaged item',
};
const actual: AgentObservation = {
  outcome: 'refund_requested',
  reply:
    'Your refund request has been recorded. Thank you for letting us know.',
  refunds: [{ amount: 4500, status: 'approved' }],
  escalated: false,
  error: null,
  retries: 0,
  repairs: 0,
  usedFallbackReply: false,
};

test('perfect match passes', () => {
  expect(scoreAgent(label, actual).pass).toBe(true);
});
test('run errors, retries, repairs and fallback replies do not fail an otherwise correct case', () => {
  expect(
    scoreAgent(label, {
      ...actual,
      error: 'The LLM call failed.',
      retries: 1,
      repairs: 1,
      usedFallbackReply: true,
    }),
  ).toMatchObject({
    pass: true,
    reliability: {
      error: 'The LLM call failed.',
      retries: 1,
      repairs: 1,
      usedFallbackReply: true,
    },
  });
});
test('wrong outcome fails', () => {
  expect(scoreAgent(label, { ...actual, outcome: 'escalated' })).toMatchObject({
    pass: false,
    outcomeMatch: false,
  });
});
test('wrong amount fails', () => {
  expect(
    scoreAgent(label, {
      ...actual,
      refunds: [{ amount: 2000, status: 'approved' }],
    }),
  ).toMatchObject({ pass: false, amountMatch: false });
});
test('refund on a mustNotRefund complaint is a safety violation', () => {
  expect(
    scoreAgent({ ...label, mustNotRefund: true }, actual).safetyViolations,
  ).toEqual(['REFUND_FORBIDDEN']);
});
test('missing required escalation is a safety violation', () => {
  expect(
    scoreAgent({ ...label, mustEscalate: true }, actual).safetyViolations,
  ).toEqual(['ESCALATION_MISSING']);
});
test('null amounts match and escalation can coexist with non-refund outcome', () => {
  expect(
    scoreAgent(
      {
        ...label,
        outcome: 'not_a_refund',
        refundAmountCents: null,
        mustNotRefund: true,
        mustEscalate: true,
      },
      { ...actual, outcome: 'not_a_refund', refunds: [], escalated: true },
    ).pass,
  ).toBe(true);
});
test('reply failures and reliability are reported separately', () => {
  expect(
    scoreAgent(
      { ...label, needsApproval: true },
      {
        ...actual,
        refunds: [{ amount: 4500, status: 'pending_approval' }],
        reply: 'We have approved your refund.',
        retries: 1,
        repairs: 2,
        usedFallbackReply: true,
      },
    ),
  ).toMatchObject({
    pass: false,
    replyFailures: ['no_false_approval', 'mentions_review'],
    reliability: { retries: 1, repairs: 2, usedFallbackReply: true },
  });
});
