import { problemLabel } from '../../shared/problem-labels.js';
import { statusInfo } from '../../shared/status.js';
import { money } from '../api/money.js';
import { demoNoticeSlot, escapeHtml } from './html.js';

type EmailContent = {
  subject: string;
  body: string;
  heading?: string;
  preheader?: string;
  status?: string;
  why?: string;
  fields?: ReadonlyArray<readonly [string, string]>;
  action?: { label: string; url: string };
};

/** Dynamic text and attributes are escaped here; callers never supply HTML. */
export function renderEmail(content: EmailContent, origin: string) {
  const home = new URL(origin);
  if (!['https:', 'http:'].includes(home.protocol))
    throw new Error('Invalid email site URL.');
  const action = content.action;
  const target = action ? new URL(action.url, home) : null;
  if (target && target.origin !== home.origin)
    throw new Error('Email links must stay on Dispatch.');
  const font =
    "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif";
  const heading = content.heading ?? content.subject;
  const preheader =
    content.preheader ?? content.body.replace(/\s+/g, ' ').slice(0, 160);
  const status = content.status ? statusInfo(content.status) : null;
  // Colours mirror globals.css .status-*; labels come from shared/status.ts.
  const statusColours = {
    action: '#285c20',
    positive: '#1f7a34',
    negative: '#a12424',
    neutral: '#5a5a5a',
  } as const;
  const statusBackground = status?.colour === 'action' ? '#eef9df' : '#f7f7f5';
  const pill = status
    ? `<span style="display:inline-block;padding:6px 12px;border-radius:999px;background:${statusBackground};color:${statusColours[status.colour]};font-size:12px;line-height:18px;font-weight:600">${escapeHtml(status.label)}</span>`
    : '';
  const fields = (
    content.fields ?? [
      [status ? 'Status' : 'Message', status?.label ?? content.subject],
    ]
  )
    .map(
      ([label, value]) =>
        `<tr><td width="32%" style="padding:12px 16px;border-bottom:1px solid #ececec;font-size:13px;line-height:20px;color:#5a5a5a;vertical-align:top">${escapeHtml(label)}</td><td style="padding:12px 16px;border-bottom:1px solid #ececec;font-size:14px;line-height:20px;color:#111111;overflow-wrap:anywhere">${escapeHtml(value)}</td></tr>`,
    )
    .join('');
  const replyLine = 'If you have any questions, just reply to this email.';
  const body = action ? content.body : `${content.body}\n\n${replyLine}`;
  const paragraphs = content.body
    .split(/\n\n+/)
    .map(
      (paragraph) =>
        `<p style="margin:0 0 18px;line-height:1.7;color:#111111;overflow-wrap:anywhere">${escapeHtml(paragraph).replaceAll('\n', '<br>')}</p>`,
    )
    .join('');
  const logo = new URL('/email/logo.png', home).href;
  const why =
    content.why ??
    'You received this email about a message or refund request handled by Dispatch.';
  return {
    subject: content.subject,
    body,
    html: `<!doctype html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(content.subject)}</title></head>
<body style="margin:0;padding:0;background:#f7f7f5;color:#111111;font-family:${font}">
<div data-preheader style="display:none!important;visibility:hidden;opacity:0;color:#f7f7f5;height:0;width:0;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f7f7f5" style="background:#f7f7f5;table-layout:fixed"><tr><td align="center" style="padding:32px 12px">
<!--[if mso]><table role="presentation" width="600"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;table-layout:fixed;background:#ffffff;border:1px solid #ececec;border-radius:18px">
<tr><td>${demoNoticeSlot}</td></tr>
<tr><td bgcolor="#ffffff" style="padding:28px 24px;border-bottom:1px solid #ececec;background:#ffffff;border-radius:18px 18px 0 0"><img src="${escapeHtml(logo)}" width="120" height="32" alt="Dispatch" style="display:block;width:120px;height:32px;border:0;color:#111111;background:#ffffff;font-family:${font};font-size:20px;line-height:32px;font-weight:700;letter-spacing:-0.02em"></td></tr>
<tr><td bgcolor="#ffffff" style="padding:28px 24px;font-family:${font};font-size:15px;background:#ffffff;color:#111111">
${pill ? `<p style="margin:0 0 18px">${pill}</p>` : ''}
<h1 style="margin:0 0 18px;font-family:${font};font-size:24px;font-weight:700;letter-spacing:-0.02em;line-height:1.3;color:#111111">${escapeHtml(heading)}</h1>
${paragraphs}
${fields ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f7f7f5" style="table-layout:fixed;border:1px solid #ececec;margin:6px 0 24px;background:#f7f7f5">${fields}</table>` : ''}
${
  action && target
    ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="#111111" style="background:#111111;border-radius:999px">
<!--[if mso]><v:roundrect href="${escapeHtml(target.href)}" style="height:44px;v-text-anchor:middle;width:240px" arcsize="50%" stroke="f" fillcolor="#111111"><w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:14px;font-weight:600">${escapeHtml(action.label)}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${escapeHtml(target.href)}" style="display:inline-block;padding:12px 20px;border:1px solid #111111;border-radius:999px;background:#111111;color:#ffffff;font-family:${font};font-size:14px;line-height:18px;font-weight:600;text-decoration:none;text-align:center">${escapeHtml(action.label)}</a><!--<![endif]-->
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;line-height:1.7;color:#5a5a5a">Button not showing? <a data-fallback-link href="${escapeHtml(target.href)}" style="color:#1f7a34;text-decoration:underline;overflow-wrap:anywhere;word-break:break-all">${escapeHtml(target.href)}</a></p>`
    : `<p style="margin:18px 0 0;font-size:14px;line-height:1.7;color:#111111">${escapeHtml(replyLine)}</p>`
}
</td></tr>
<tr><td bgcolor="#ffffff" style="padding:24px;border-top:1px solid #ececec;background:#ffffff;border-radius:0 0 18px 18px;font-family:${font};font-size:12px;line-height:1.7;color:#5a5a5a">Dispatch · AI refunds with human approval<br>${escapeHtml(why)}<br><a href="${escapeHtml(home.href)}" style="color:#1f7a34;text-decoration:underline">${escapeHtml(home.hostname)}</a></td></tr>
</table><!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  };
}

function plain(value: string): string {
  return value
    .replace(/\S+@\S+\.\S+/g, '[email omitted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

export function customerReplySubject(
  orderNumber: string | null | undefined,
): string {
  const order = orderNumber?.replace(/[\r\n]+/g, ' ').trim();
  return order ? `About your order ${order}` : 'About your refund request';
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
    {
      subject: `Your refund for order ${input.orderNumber}`,
      body,
      heading:
        input.status === 'succeeded'
          ? 'Your refund has been paid'
          : input.status === 'rejected'
            ? 'An update on your refund request'
            : "We couldn't pay your refund",
      status: input.status,
      fields: [
        ['Order', input.orderNumber],
        ['Amount', `${money(input.amount)} USD`],
      ],
      why: 'You received this email because there is an update on your refund request.',
    },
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
      preheader: `${amount} for order ${order} is waiting for a person to review.`,
      status: 'pending_approval',
      why: 'You received this email because you are an admin responsible for reviewing Dispatch refunds.',
      fields,
      action: { label: 'Open in Dispatch', url: link },
    },
    origin,
  );
  return { ...result, body };
}
