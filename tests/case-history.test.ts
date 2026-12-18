import { expect, test } from 'vitest';
import { caseHistory } from '../src/api/case-history.js';
import { withoutEmailAddresses } from '../src/api/privacy.js';
import { replyStatusChange } from '../web/lib/case-history.js';
import { emailRecipient } from '../web/lib/email.js';
const directory = new Map([['admin@example.test', 'Noah']]);
const approved = {
  status: 'succeeded',
  approvedBy: 'admin@example.test',
  approvedAt: new Date('2026-12-01T10:00:00Z'),
  rejectedBy: null,
  rejectedAt: null,
};
const paid = {
  action: 'refund.succeeded',
  createdAt: new Date('2026-12-01T10:01:00Z'),
};
test('human approval and payment follow the agent trace in chronological order, using display names', () => {
  expect(caseHistory(approved, [paid], directory)).toEqual([
    {
      by: 'person',
      text: 'Approved by Noah',
      at: approved.approvedAt.toISOString(),
      change: 'approved',
    },
    {
      by: 'payment',
      text: 'Paid through Stripe',
      at: paid.createdAt.toISOString(),
      change: 'paid',
    },
  ]);
});
test('rejection and payment failure have plain labels and recorded times', () => {
  expect(
    caseHistory(
      {
        ...approved,
        status: 'rejected',
        approvedAt: null,
        approvedBy: null,
        rejectedBy: 'admin@example.test',
        rejectedAt: approved.approvedAt,
      },
      [],
      directory,
    )[0],
  ).toMatchObject({
    by: 'person',
    text: 'Rejected by Noah',
    change: 'rejected',
  });
  expect(
    caseHistory(
      { ...approved, status: 'failed' },
      [{ ...paid, action: 'refund.failed' }],
      directory,
    )[1],
  ).toMatchObject({
    by: 'payment',
    text: 'Payment failed',
    change: 'marked as failed',
  });
});
test('waiting refunds add no events; automatic approval adds no invented person', () => {
  expect(
    caseHistory({ ...approved, status: 'pending_approval' }, [paid], directory),
  ).toEqual([]);
  expect(caseHistory(undefined, [], directory)).toEqual([]);
  expect(
    caseHistory(
      { ...approved, approvedAt: null, approvedBy: null },
      [paid],
      directory,
    ),
  ).toHaveLength(1);
});
test('payment events sort by time and unrelated audit actions are omitted', () => {
  const earlier = {
    ...paid,
    action: 'refund.failed',
    createdAt: new Date('2026-12-01T09:59:00Z'),
  };
  expect(
    caseHistory(
      approved,
      [paid, { ...paid, action: 'refund.processing' }, earlier],
      directory,
    ).map((event) => event.text),
  ).toEqual(['Payment failed', 'Approved by Noah', 'Paid through Stripe']);
});
test('reply note uses a later recorded change and the true sent or captured time', () => {
  const history = caseHistory(approved, [paid], directory);
  const sentAt = '2026-12-01T09:00:00Z';
  expect(
    replyStatusChange({ status: 'sent', sentAt, capturedAt: null }, history),
  ).toEqual({ at: sentAt, label: 'Sent', change: 'paid' });
  expect(
    replyStatusChange(
      { status: 'captured', capturedAt: sentAt, sentAt: null },
      history,
    )?.label,
  ).toBe('Captured');
  expect(
    replyStatusChange(
      { status: 'sent', sentAt: '2026-12-01T11:00:00Z', capturedAt: null },
      history,
    ),
  ).toBeNull();
  expect(
    replyStatusChange(
      { status: 'pending', sentAt: null, capturedAt: null },
      history,
    ),
  ).toBeNull();
  expect(replyStatusChange(undefined, history)).toBeNull();
});
test('viewer data hides addresses recursively, including facts and steps, without changing dates', () => {
  const input = {
    customer: 'ngozi@example.test',
    facts: { summary: 'Contact ngozi@example.test' },
    steps: [{ text: 'Write to ngozi@example.test' }],
    at: new Date(),
  };
  const result = withoutEmailAddresses(input);
  expect(JSON.stringify(result)).not.toContain('ngozi@example.test');
  expect(result.at).toBe(input.at);
  expect(input.customer).toBe('ngozi@example.test');
  expect(
    emailRecipient({
      toEmail: 'ngozi@example.test',
      recipientRole: 'Customer',
    }),
  ).toBe('the customer');
  expect(
    emailRecipient({
      toEmail: 'admin@example.test',
      recipientRole: 'Approver',
    }),
  ).toBe('the approver');
  expect(
    emailRecipient(
      { toEmail: 'ngozi@example.test', recipientRole: 'Customer' },
      true,
    ),
  ).toBe('ngozi@example.test');
});
