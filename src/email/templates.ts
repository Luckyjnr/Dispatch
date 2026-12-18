import { problemLabel } from '../../shared/problem-labels.js';
import { money } from '../api/money.js';
import { demoNoticeSlot, escapeHtml } from './html.js';

type EmailContent = {
  subject: string;
  body: string;
  heading?: string;
  fields?: ReadonlyArray<readonly [string, string]>;
  action?: { label: string; url: string };
};

/** Dynamic text and attributes are escaped here; callers never supply HTML. */
export function renderEmail(content: EmailContent, origin: string) {
  const home = new URL(origin);
  if (!['https:', 'http:'].includes(home.protocol))
    throw new Error('Invalid email site URL.');
  const action = content.action ?? { label: 'Visit Dispatch', url: home.href };
  const target = new URL(action.url, home);
  if (target.origin !== home.origin)
    throw new Error('Email links must stay on Dispatch.');
  const fields =
    content.fields
      ?.map(
        ([label, value]) =>
          `<tr><td style="padding:10px 12px;border-bottom:1px solid #ececec;font-size:13px;color:#5a5a5a;vertical-align:top;width:32%">${escapeHtml(label)}</td><td style="padding:10px 12px;border-bottom:1px solid #ececec;font-size:14px;color:#111111;overflow-wrap:anywhere">${escapeHtml(value)}</td></tr>`,
      )
      .join('') ?? '';
  const paragraphs = content.body
    .split(/\n\n+/)
    .map(
      (paragraph) =>
        `<p style="margin:0 0 18px;line-height:1.7;color:#333333;overflow-wrap:anywhere">${escapeHtml(paragraph).replaceAll('\n', '<br>')}</p>`,
    )
    .join('');
  return {
    subject: content.subject,
    body: content.body,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(content.subject)}</title></head><body style="margin:0;padding:0;background:#f7f7f5;color:#111111;font-family:Arial,Helvetica,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7f5"><tr><td align="center" style="padding:24px 12px"><!--[if mso]><table role="presentation" width="600"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #ececec;border-radius:18px"><tr><td>${demoNoticeSlot}</td></tr><tr><td style="padding:28px 24px;border-bottom:1px solid #ececec;font-size:26px;font-weight:700;letter-spacing:-1px;color:#111111">Dispatch</td></tr><tr><td style="padding:28px 24px;font-size:15px"><h1 style="margin:0 0 20px;font-size:24px;line-height:1.3;color:#111111">${escapeHtml(content.heading ?? content.subject)}</h1>${fields ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #ececec;margin-bottom:24px;background:#f7f7f5">${fields}</table>` : ''}${paragraphs}<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#111111" style="border-radius:8px;text-align:center;mso-padding-alt:14px 22px"><a href="${escapeHtml(target.href)}" style="display:inline-block;padding:14px 22px;color:#ffffff;background:#111111;text-decoration:none;font-size:14px;font-weight:700;border-radius:8px">${escapeHtml(action.label)}</a></td></tr></table></td></tr><tr><td style="padding:20px 24px;border-top:1px solid #ececec;font-size:12px;line-height:1.6;color:#5a5a5a">Dispatch · AI refunds with human approval<br><a href="${escapeHtml(home.href)}" style="color:#333333;text-decoration:underline">${escapeHtml(home.hostname)}</a></td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`,
  };
}

function plain(value: string): string {
  return value
    .replace(/\S+@\S+\.\S+/g, '[email omitted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

export function refundEmail(
  input: { status: string; amount: number; orderNumber: string },
  origin: string,
) {
  const body =
    input.status === 'succeeded'
      ? `Your refund of ${money(input.amount)} for order ${input.orderNumber} has been paid. It can take 5 to 10 working days to show on your statement.`
      : input.status === 'rejected'
        ? `We looked at your request for order ${input.orderNumber} and couldn't approve the refund. A member of our team will contact you.`
        : `We're sorry, but the refund of ${money(input.amount)} for order ${input.orderNumber} could not be paid. Our team will be in touch.`;
  return renderEmail(
    { subject: `Your refund for order ${input.orderNumber}`, body },
    origin,
  );
}

export function approvalEmail(
  input: {
    firstName: string;
    reviewerName?: string;
    orderNumber: string;
    amount: number;
    currency?: string;
    problem: string;
    summary: string;
    complaintId: string;
    createdAt?: Date;
    now?: Date;
  },
  origin: string,
) {
  const amount = money(input.amount);
  const order = plain(input.orderNumber);
  const minutes = Math.max(
    0,
    Math.floor(
      ((input.now ?? new Date()).getTime() -
        (input.createdAt ?? input.now ?? new Date()).getTime()) /
        60_000,
    ),
  );
  const waited =
    minutes === 0
      ? 'Just requested'
      : minutes < 60
        ? `${String(minutes)} minute${minutes === 1 ? '' : 's'}`
        : `${String(Math.floor(minutes / 60))} hour${minutes < 120 ? '' : 's'}`;
  const fields: Array<[string, string]> = [
    ['Reviewer', plain(input.reviewerName ?? 'Admin')],
    ['Customer', plain(input.firstName)],
    ['Order', order],
    ['Amount', `${amount} ${(input.currency ?? 'usd').toUpperCase()}`],
    ['Problem', problemLabel(input.problem)],
    ['Reason', plain(input.summary)],
    ['Waiting when queued', waited],
  ];
  const link = new URL(
    `/inbox/${encodeURIComponent(input.complaintId)}`,
    origin,
  ).href;
  const disclaimer =
    'Sign in and review the case before approving or rejecting. Opening this link does not approve a refund.';
  const body = `${fields.map(([label, value]) => `${label}: ${value}`).join('\n')}\n\nOpen in Dispatch: ${link}\n\n${disclaimer}`;
  const result = renderEmail(
    {
      subject: `Approval needed: ${amount} refund for order ${order}`,
      body: disclaimer,
      heading: 'A refund needs your approval',
      fields,
      action: { label: 'Open in Dispatch', url: link },
    },
    origin,
  );
  return { ...result, body };
}
