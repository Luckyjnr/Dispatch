import { describe, expect, test } from 'vitest';
import { previewEmails } from '../src/email/preview-samples.js';
import {
  approvalEmail,
  renderEmail,
  refundEmail,
} from '../src/email/templates.js';
import { redirectEmail } from '../src/email/delivery.js';

const origin = 'https://dispatchrefunds.tech';
describe.each(Object.entries(previewEmails()))('%s', (_name, email) => {
  test('has a shared, self-contained table layout and nonempty text', () => {
    expect(email.body.trim().length).toBeGreaterThan(0);
    expect(email.html).toContain('<!doctype html>');
    expect(email.html).toContain('max-width:600px');
    expect(email.html).toContain('role="presentation"');
    expect(email.html).toContain('Dispatch · AI refunds with human approval');
    expect(email.html).toContain(origin);
    expect(email.html).not.toMatch(/<img|<script|<link|<iframe|onerror=/i);
    expect(email.html.match(/<a /g)).toHaveLength(2); // Primary action and footer.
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
    expect(email.html).not.toContain('<img');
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
    renderEmail({ subject: 'Your message to Dispatch', body }, origin).body,
  ).toBe(body);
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
