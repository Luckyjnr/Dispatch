import { money } from '../api/money.js';
import { problemLabel } from '../../shared/problem-labels.js';
export type SlackKind =
  'approval_needed' | 'refund_approved' | 'refund_rejected' | 'payment_failed';
type Mrkdwn = { type: 'mrkdwn'; text: string; verbatim: true };
export type SlackMessage = {
  text: string;
  unfurl_links: false;
  unfurl_media: false;
  blocks: (
    | {
        type: 'header';
        text: { type: 'plain_text'; text: string; emoji: false };
      }
    | { type: 'section'; fields: Mrkdwn[] }
    | {
        type: 'actions';
        elements: {
          type: 'button';
          text: { type: 'plain_text'; text: string };
          url: string;
        }[];
      }
  )[];
};
export function slackText(value: string, limit = 200): string {
  const source = value
    .replace(/https:\/\/hooks\.slack\.com\/services\/\S+/gi, '[redacted]')
    .replace(/[^\s<>]+@[^\s<>]+/g, '[email removed]')
    .replace(/\s+/g, ' ')
    .trim();
  let escaped = '';
  for (const char of source) {
    const safe =
      char === '&'
        ? '&amp;'
        : char === '<'
          ? '&lt;'
          : char === '>'
            ? '&gt;'
            : char;
    if (escaped.length + safe.length > limit - 1) return `${escaped}…`;
    escaped += safe;
  }
  return escaped;
}
export function refundMessage(
  kind: SlackKind,
  input: {
    amount: number;
    customerName: string | null;
    orderNumber: string;
    problem: unknown;
    summary: string | null;
    complaintId: string | null;
    status: string;
    approvedBy: string | null;
    rejectedBy?: string | null;
  },
  webOrigin: string,
): SlackMessage {
  const header =
    kind === 'approval_needed'
      ? `${money(input.amount)} refund waiting for approval`
      : kind === 'refund_approved'
        ? `${money(input.amount)} refund approved`
        : kind === 'refund_rejected'
          ? `${money(input.amount)} refund rejected`
          : `${money(input.amount)} refund payment failed`;
  const payment =
    kind === 'refund_approved'
      ? input.status === 'succeeded'
        ? 'Paid once'
        : 'Payment in progress'
      : null;
  const approver =
    input.approvedBy && !input.approvedBy.includes('@')
      ? input.approvedBy
      : 'a team member';
  const rejecter =
    input.rejectedBy && !input.rejectedBy.includes('@')
      ? input.rejectedBy
      : 'a team member';
  const problem = problemLabel(input.problem);
  const summary = input.summary?.replace(/\s+/g, ' ').trim() ?? '';
  const reason = summary.toLowerCase() === problem.toLowerCase() ? '' : summary;
  function field(label: string, value: string, limit = 200): Mrkdwn {
    const prefix = `*${label}*\n`;
    return {
      type: 'mrkdwn',
      verbatim: true,
      text: `${prefix}${slackText(value, Math.min(limit, 200 - prefix.length))}`,
    };
  }
  const fields = [
    field('Customer', input.customerName ?? 'Customer'),
    field('Order', input.orderNumber),
    field('Problem', problem),
  ];
  if (reason) fields.push(field('Reason', reason, 120));
  if (kind === 'refund_approved')
    fields.push(
      field('Approved by', approver),
      field('Payment', payment ?? 'Payment in progress'),
    );
  if (kind === 'refund_rejected') fields.push(field('Rejected by', rejecter));
  return {
    text: slackText(
      `${header}. ${payment ? `${payment}. Approved by ${approver}. ` : ''}${input.customerName ?? 'Customer'}. Order ${input.orderNumber}. ${reason}`,
    ),
    unfurl_links: false,
    unfurl_media: false,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: header, emoji: false },
      },
      { type: 'section', fields },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: 'Review in Dispatch' },
            url: new URL(
              input.complaintId
                ? `/inbox/${encodeURIComponent(input.complaintId)}`
                : '/inbox?status=waiting',
              webOrigin,
            ).toString(),
          },
        ],
      },
    ],
  };
}
