import { expect, test } from 'vitest';
import { formatTime } from '../web/lib/time.js';
import { statusInfo } from '../shared/status.js';
test('local times use today, yesterday and a short date', () => {
  const now = new Date(2026, 10, 9, 12, 0);
  expect(formatTime(new Date(2026, 10, 9, 8, 2).toISOString(), now)).toBe(
    'Today, 08:02',
  );
  expect(formatTime(new Date(2026, 10, 8, 17, 40).toISOString(), now)).toBe(
    'Yesterday, 17:40',
  );
  expect(formatTime(new Date(2026, 10, 3, 8, 2).toISOString(), now)).toBe(
    '3 Nov, 08:02',
  );
  expect(
    formatTime(
      new Date(2026, 9, 31, 17, 40).toISOString(),
      new Date(2026, 10, 1, 0, 1),
    ),
  ).toBe('Yesterday, 17:40');
});
test.each([
  ['pending_approval', 'Waiting for approval'],
  ['approved', 'Approved'],
  ['processing', 'Paying'],
  ['succeeded', 'Paid'],
  ['failed', 'Payment failed'],
  ['rejected', 'Rejected'],
  ['escalated', 'Passed to a person'],
  ['no_refund', 'Already refunded'],
  ['not_a_refund', 'Not a refund'],
])('shared label for %s', (status, label) => {
  expect(statusInfo(status).label).toBe(label);
});

test('problem types and refund reasons use the same plain labels', async () => {
  const { problemLabel, plainRefundReason } =
    await import('../shared/problem-labels.js');
  const labels = {
    damaged: 'Damaged',
    defective: 'Defective',
    wrong_item: 'Wrong item',
    missing_part: 'Missing part',
    not_delivered: 'Not delivered',
    other: 'Other',
  };
  for (const [value, label] of Object.entries(labels)) {
    expect(problemLabel(value)).toBe(label);
    expect(plainRefundReason(value)).toBe(label);
  }
  expect(plainRefundReason('wrong_item: received a shirt')).toBe(
    'Wrong item: received a shirt',
  );
  expect(plainRefundReason('Damaged bowl; please review')).toBe(
    'Damaged bowl; please review',
  );
  expect(problemLabel('unknown_value')).toBe('Other');
});

test('email delivery labels use recorded outcomes, not in-flight attempt counts', async () => {
  const { emailDeliveryState } = await import('../web/lib/email.js');
  const inFlight = {
    status: 'pending',
    attempts: 1,
    sentAt: null,
    lastErrorCode: null,
  };
  expect(emailDeliveryState(inFlight)).toBe('waiting');
  expect(
    emailDeliveryState({ ...inFlight, lastErrorCode: 'ECONNREFUSED' }),
  ).toBe('retrying');
  expect(
    emailDeliveryState({
      ...inFlight,
      status: 'failed',
      lastErrorCode: 'SEND_FAILED',
    }),
  ).toBe('failed');
  expect(
    emailDeliveryState({
      ...inFlight,
      status: 'sent',
      sentAt: '2026-11-09T10:00:00Z',
    }),
  ).toBe('sent');
  expect(emailDeliveryState({ ...inFlight, status: 'sent' })).toBe('waiting');
  expect(emailDeliveryState()).toBe('not_queued');
});

test('captured email has a distinct state and its preview iframe has no script permissions', async () => {
  const { readFile } = await import('node:fs/promises');
  const { emailDeliveryState } = await import('../web/lib/email.js');
  expect(
    emailDeliveryState({
      status: 'captured',
      sentAt: null,
      lastErrorCode: null,
    }),
  ).toBe('captured');
  const component = await readFile(
    new URL('../web/components/email-delivery.tsx', import.meta.url),
    'utf8',
  );
  expect(component).toContain('sandbox=""');
  expect(component).toContain('srcDoc={email.html}');
  expect(component).not.toContain('allow-scripts');
  expect(component).not.toContain('allow-same-origin');
  expect(component).toContain('Demo: this email was not sent.');
});

test('case email list shows delivery time only and refund amount has no spaced monospace styling', async () => {
  const { readFile } = await import('node:fs/promises');
  const { money } = await import('../web/lib/format.js');
  expect(money(90000)).toBe('$900.00');
  const email = await readFile(
    new URL('../web/components/email-delivery.tsx', import.meta.url),
    'utf8',
  );
  expect(email).not.toContain('value={email.createdAt}');
  expect(email).toContain('emailRecipient(email, showAddress)');
  const card = await readFile(
    new URL('../web/components/refund-card.tsx', import.meta.url),
    'utf8',
  );
  expect(card).toContain('className="refund-value"');
  expect(card).not.toContain('refund-value mono');
});
