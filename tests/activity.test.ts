import { expect, test } from 'vitest';
import { describeActivity } from '../src/api/activity.js';
const base = { name: 'Ada Okafor', amount: 4500, actor: 'system', data: {} };
test.each([
  ['refund.succeeded', {}, 'Refunded Ada Okafor $45.00.'],
  [
    'refund.requested',
    { status: 'pending_approval' },
    "Ada Okafor's $45.00 refund is waiting for approval.",
  ],
  ['refund.rejected', {}, "Rejected Ada Okafor's $45.00 refund."],
  ['refund.failed', {}, "Ada Okafor's $45.00 refund payment failed."],
  [
    'complaint.escalated',
    { reason: 'Delivery question' },
    "Passed Ada Okafor's complaint to a person: Delivery question.",
  ],
  [
    'complaint.escalated',
    { reason: 'EXCEEDS_BALANCE' },
    "Passed Ada Okafor's complaint to a person: The requested amount exceeds the remaining balance.",
  ],
  [
    'complaint.escalated',
    { reason: 'Suspicious message (possible prompt injection)' },
    "Passed Ada Okafor's complaint to a person: The message tried to instruct the agent.",
  ],
  [
    'complaint.already_refunded',
    {},
    "Ada Okafor's order was already refunded.",
  ],
  [
    'agent.finished',
    { status: 'no_refund' },
    "Ada Okafor's order was already refunded.",
  ],
])('maps %s into plain words', (action, data, message) => {
  expect(describeActivity({ ...base, action, data })?.message).toBe(message);
});
test('human approval uses the recorded approver, not an inferred identity', () => {
  expect(
    describeActivity({
      ...base,
      name: 'Ibrahim Ali',
      amount: 75000,
      actor: 'human',
      action: 'refund.approved',
      data: { approved_by: 'noah@example.com' },
      approvedBy: 'Noah',
    }),
  ).toEqual({
    kind: 'approved',
    message: "Noah approved Ibrahim Ali's $750.00 refund.",
  });
  expect(
    describeActivity({
      ...base,
      actor: 'human',
      action: 'refund.approved',
      approvedBy: 'noah@example.com',
    })?.message,
  ).toBe("A team member approved Ada Okafor's $45.00 refund.");
});
test.each([
  'refund.processing',
  'refund.outcome_unknown',
  'session.created',
  'unknown.action',
  'agent.finished',
  'refund.requested',
  'refund.approved',
])('omits non-feed action %s', (action) => {
  expect(describeActivity({ ...base, action })).toBeNull();
});
