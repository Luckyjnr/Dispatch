import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import { previewEmails } from '../src/email/preview-samples.js';
import {
  approvalEmail,
  customerReplySubject,
  renderEmail,
  refundEmail,
} from '../src/email/templates.js';
import { redirectEmail } from '../src/email/delivery.js';

const origin = 'https://dispatchrefunds.tech';
describe.each(Object.entries(previewEmails()))('%s', (name, email) => {
  test('has a shared, self-contained table layout and nonempty text', () => {
    expect(email.body.trim().length).toBeGreaterThan(0);
    expect(email.html).toContain('<!doctype html>');
    expect(email.html).toContain('max-width:600px');
    expect(email.html).toContain('role="presentation"');
    expect(email.html).toContain('Dispatch · AI refunds with human approval');
    expect(email.html).toContain(origin);
    expect(email.html).not.toMatch(/<script|<link|<iframe|onerror=/i);
    const staff = name === 'approval-needed';
    expect(email.html.match(/<a /g)).toHaveLength(staff ? 3 : 1);
    expect(email.html).toContain('data-preheader');
    expect(email.html).toContain('display:none!important');
    expect(email.html).not.toContain('Built by');
    expect(email.body).not.toContain('Built by');
    if (staff) {
      expect(email.html).toContain('data-fallback-link');
      expect(email.html).toContain('<v:roundrect');
      expect(email.html).toContain('Open in Dispatch');
    } else {
      expect(email.html).not.toContain('Button not showing?');
      expect(email.html).not.toContain('data-fallback-link');
      expect(email.html).not.toContain('<v:roundrect');
      expect(email.html).toContain(
        'If you have any questions, just reply to this email.',
      );
      expect(email.body).toBeTruthy();
      expect(
        email.body.endsWith(
          'If you have any questions, just reply to this email.',
        ),
      ).toBe(true);
    }
    expect(email.html).toContain('You received this email');
    expect(email.html.match(/<img /g)).toHaveLength(1);
    expect(email.html).toContain(
      `src="${origin}/email/logo.png" width="120" height="32" alt="Dispatch"`,
    );
  });
  test('redirect adds an escaped banner inside the document without changing delivery identity', () => {
    const message = {
      from: 'Dispatch',
      to: 'Ada <ada@example.test>',
      text: email.body,
      html: email.html,
      subject: email.subject,
      messageId: '<stable@dispatch.local>',
    };
    const demo = redirectEmail(message, 'demo@example.test');
    expect(demo.text).toBe(
      `Demo: originally for ${message.to}\n\n${email.body}`,
    );
    expect(demo.html).toMatch(/^<!doctype html>/);
    expect(demo.html).toContain(
      'Demo: originally for Ada &lt;ada@example.test&gt;',
    );
    expect(demo.html?.indexOf('Demo: originally')).toBeLessThan(
      demo.html?.indexOf('<h1') ?? 0,
    );
    expect(demo.messageId).toBe(message.messageId);
    expect(message.to).toBe('Ada <ada@example.test>');
    expect(redirectEmail(message, '')).toBe(message);
  });
});

test('all dynamic customer and model text is escaped, never an attribute or URL', () => {
  const attack = '<script>alert(1)</script>"><img onerror="alert(1)">';
  const approval = approvalEmail(
    {
      firstName: attack,
      reviewerName: attack,
      orderNumber: attack,
      amount: 75000,
      problem: 'damaged',
      summary: attack,
      complaintId: attack,
    },
    origin,
  );
  for (const email of [
    approval,
    renderEmail({ subject: attack, body: attack }, origin),
    refundEmail(
      { status: 'succeeded', amount: 4500, orderNumber: attack },
      origin,
    ),
  ]) {
    expect(email.html).not.toContain('<script>');
    expect(email.html.match(/<img /g)).toHaveLength(1);
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toContain('&quot;&gt;&lt;img');
    for (const match of email.html.matchAll(/href="([^"]+)"/g)) {
      expect(new URL(match[1] ?? '').origin).toBe(origin);
    }
  }
});

test('approval summary includes currency and queue age, with a review-only case link', () => {
  const email = previewEmails()['approval-needed'];
  expect(email.subject).toBe(
    'Approval needed: $750.00 refund for order DSP-0007',
  );
  for (const value of [
    'Ada',
    '$750.00 USD',
    '24 minutes',
    'cracked screen',
    'Open in Dispatch',
  ])
    expect(email.html).toContain(value);
  expect(email.body).toContain('Opening this link does not approve a refund.');
  expect(email.html).not.toMatch(/\/approve|\/reject/);
});

test('customer text is retained exactly and links reject unsafe origins or schemes', () => {
  const body = 'Hello <customer>\n\nYour request is under review.';
  expect(
    renderEmail({ subject: 'About your order DSP-0001', body }, origin).body,
  ).toBe(`${body}\n\nIf you have any questions, just reply to this email.`);
  expect(() =>
    renderEmail({ subject: 'Test', body }, 'javascript:alert(1)'),
  ).toThrow();
  expect(() =>
    renderEmail(
      {
        subject: 'Test',
        body,
        action: { label: 'Go', url: 'https://evil.example' },
      },
      origin,
    ),
  ).toThrow();
});

test('logo URL follows WEB_ORIGIN and is the only external image', () => {
  const email = renderEmail(
    { subject: 'Test', body: 'Hello' },
    'https://preview.example.test',
  );
  expect(email.html).toContain(
    'src="https://preview.example.test/email/logo.png"',
  );
  expect(email.html.match(/<img /g)).toHaveLength(1);
  expect(email.html).not.toContain('dispatchrefunds.tech');
});

test.each([
  ['pending_approval', 'Waiting for approval', '#285c20'],
  ['approved', 'Approved', '#5a5a5a'],
  ['succeeded', 'Paid', '#1f7a34'],
  ['rejected', 'Rejected', '#5a5a5a'],
  ['failed', 'Payment failed', '#a12424'],
])('status %s uses the dashboard label and colour', (status, label, colour) => {
  const email = renderEmail({ subject: 'Test', body: 'Hello', status }, origin);
  expect(email.html).toContain(
    `color:${colour};font-size:12px;line-height:18px;font-weight:600">${label}</span>`,
  );
});

test('preheader is escaped and fallback link matches both Outlook and standard buttons', () => {
  const email = renderEmail(
    {
      subject: 'Test',
      body: 'Text',
      preheader: '<script>alert(1)</script>',
      action: { label: 'Open in Dispatch', url: '/inbox/123' },
    },
    origin,
  );
  expect(email.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(email.html).not.toContain('<script>');
  expect(
    [...email.html.matchAll(/href="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((href) => href === `${origin}/inbox/123`),
  ).toHaveLength(3);
});

test('email logo is a transparent 2x PNG with fixed display dimensions', async () => {
  const png = await readFile(
    new URL('../web/public/email/logo.png', import.meta.url),
  );
  expect(png.subarray(0, 8)).toEqual(
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  );
  expect(png.readUInt32BE(16)).toBe(240);
  expect(png.readUInt32BE(20)).toBe(64);
  expect(png[25]).toBe(6); // RGBA, including the exported transparent background.
});

test('reply subjects use the order number when known without guessing one', () => {
  expect(customerReplySubject('DSP-0015')).toBe('About your order DSP-0015');
  expect(customerReplySubject(null)).toBe('About your refund request');
  expect(previewEmails()['agent-reply-approved'].subject).toBe(
    'About your order DSP-0001',
  );
  expect(previewEmails()['agent-reply-escalated'].subject).toBe(
    'About your refund request',
  );
});
