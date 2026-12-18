import {
  approvalEmail,
  refundEmail,
  renderEmail,
  customerReplySubject,
} from './templates.js';

/** Offline fixtures only: no database, configuration loading or delivery. */
export function previewEmails() {
  const origin = 'https://dispatchrefunds.tech';
  return {
    'approval-needed': approvalEmail(
      {
        firstName: 'Ada',
        reviewerName: 'Noah',
        orderNumber: 'DSP-0007',
        amount: 75000,
        currency: 'usd',
        problem: 'damaged',
        summary: 'The monitor arrived with a cracked screen.',
        complaintId: '00000000-0000-4000-8000-000000000007',
        createdAt: new Date('2026-01-01T12:00:00Z'),
        now: new Date('2026-01-01T12:24:00Z'),
      },
      origin,
    ),
    'agent-reply-approved': renderEmail(
      {
        subject: customerReplySubject('DSP-0001'),
        status: 'approved',
        heading: 'An update on your message',
        body: "We've approved a refund of $45.00 for order DSP-0001. Thank you for letting us know.",
      },
      origin,
    ),
    'agent-reply-waiting': renderEmail(
      {
        subject: customerReplySubject('DSP-0007'),
        status: 'pending_approval',
        heading: 'An update on your message',
        body: "We've received your refund request for $750.00 on order DSP-0007. Our team is reviewing it and will be in touch.",
      },
      origin,
    ),
    'agent-reply-escalated': renderEmail(
      {
        subject: customerReplySubject(null),
        status: 'escalated',
        heading: 'An update on your message',
        body: 'Thanks for getting in touch. A member of our team will review your message and reply to you directly.',
      },
      origin,
    ),
    'agent-reply-already-refunded': renderEmail(
      {
        subject: customerReplySubject('DSP-0001'),
        status: 'no_refund',
        heading: 'An update on your message',
        body: 'Order DSP-0001 has already been refunded. If something else is wrong, please reply and our team will help.',
      },
      origin,
    ),
    'refund-paid': refundEmail(
      { status: 'succeeded', amount: 4500, orderNumber: 'DSP-0001' },
      origin,
    ),
    'refund-rejected': refundEmail(
      { status: 'rejected', amount: 75000, orderNumber: 'DSP-0007' },
      origin,
    ),
    'refund-failed': refundEmail(
      { status: 'failed', amount: 4500, orderNumber: 'DSP-0001' },
      origin,
    ),
    'delivery-test': renderEmail(
      { subject: 'Dispatch test email', body: 'Dispatch email delivery test.' },
      origin,
    ),
  };
}
