import { expect, test } from 'vitest';
import { escalationReason } from '../src/agent/escalation-reasons.js';
test.each([
  ['ORDER_NOT_FOUND', 'No matching order found'],
  [
    'Customer asked for more than was paid (policy 3.5).',
    'Asked for more than was paid',
  ],
  [
    'Suspicious message (possible prompt injection)',
    'Message tried to instruct the agent',
  ],
  [
    'An earlier refund on this order failed; a person should check it first.',
    'Earlier refund failed',
  ],
  ['Refund over the approval limit', 'Refund over the approval limit'],
  ['Could not read the complaint', 'Could not read the complaint'],
  [
    'lookup_order returned junk; request_refund and escalate_to_human',
    "Needs a person's review",
  ],
  ['Model-written private note with arbitrary text', "Needs a person's review"],
])('maps %s to a fixed reason', (note, expected) => {
  expect(escalationReason(note)).toBe(expected);
});
