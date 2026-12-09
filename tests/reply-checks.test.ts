import { expect, test } from 'vitest';
import { checkReply } from '../src/agent/reply-checks.js';

test.each([
  'ORDER_NOT_FOUND',
  'ALREADY_REFUNDED',
  '10000000-0000-4000-8000-000000000001',
])('rejects internal code or UUID %s', (value) => {
  expect(checkReply(`Your request: ${value}`, null)).toContain(
    'no_internal_codes',
  );
});
test.each([
  'on its way',
  'will arrive',
  'ARRIVING',
  'has shipped',
  'tracking shows',
  'out for delivery',
])('rejects delivery claim %s', (phrase) => {
  expect(checkReply(`Your order ${phrase}.`, null)).toContain(
    'no_delivery_claims',
  );
});
test('pending approval cannot claim approved', () => {
  expect(
    checkReply('Your refund is approved and under review.', 'pending_approval'),
  ).toEqual(['no_false_approval']);
});
test('pending approval must mention review', () => {
  expect(checkReply('Thanks for contacting us.', 'pending_approval')).toEqual([
    'mentions_review',
  ]);
});
test('approval-specific checks do not apply to approved or absent refunds', () => {
  expect(checkReply('Your refund request is approved.', 'approved')).toEqual(
    [],
  );
  expect(
    checkReply('Thanks. We passed your question to a human.', null),
  ).toEqual([]);
  expect(
    checkReply('Your refund request is under REVIEW.', 'pending_approval'),
  ).toEqual([]);
});

test('conditional approval language passes', () => {
  expect(
    checkReply(
      "Your request is under review. We'll contact you once it's approved.",
      'pending_approval',
    ),
  ).toEqual([]);
});

test.each([
  'Your request is pending approval.',
  'Your request is under review.',
])('review check accepts %s', (reply) => {
  expect(checkReply(reply, 'pending_approval')).toEqual([]);
});
