import { randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { config } from '../src/config/env.js';
import { emails } from '../src/db/schema.js';
import { renderEmail } from '../src/email/templates.js';
import { sendPendingEmails } from '../src/email/sender.js';
import { testDb } from './db-helper.js';
import { FakeMailTransport } from './fakes/fake-mail.js';

vi.mock('../src/config/env.js', async (original) => {
  const module = await original<typeof import('../src/config/env.js')>();
  return {
    ...module,
    config: {
      ...module.config,
      EMAIL_DELIVERY: 'capture',
      MAIL_REPLY_TO: 'support@example.test',
      MAIL_REDIRECT_TO: 'demo@example.test',
    },
  };
});
afterEach(() => {
  Object.assign(config, { EMAIL_DELIVERY: 'capture', MAIL_PROVIDER: 'smtp' });
});
async function queue() {
  const message = renderEmail(
    { subject: 'Your refund', body: 'Your refund has been paid.' },
    'https://dispatchrefunds.tech',
  );
  const [row] = await testDb
    .insert(emails)
    .values({
      id: randomUUID(),
      kind: 'agent_reply',
      dedupeKey: randomUUID(),
      toEmail: 'customer@example.test',
      ...message,
    })
    .returning();
  if (!row) throw new Error('Missing email fixture');
  return row;
}
test('capture stores exact content and time, never calls a provider and is idempotent', async () => {
  Object.assign(config, { MAIL_PROVIDER: 'sendbyte' }); // Even provider creation is bypassed.
  const before = await queue();
  const transport = new FakeMailTransport();
  transport.failure = new Error('A provider must not be called');
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 0,
    failed: 0,
    pending: 0,
    captured: 1,
  });
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 0,
    failed: 0,
    pending: 0,
    captured: 0,
  });
  expect(transport.messages).toHaveLength(0);
  expect((await testDb.select().from(emails))[0]).toMatchObject({
    subject: before.subject,
    body: before.body,
    html: before.html,
    toEmail: before.toEmail,
    status: 'captured',
    attempts: 0,
    sentAt: null,
    providerId: null,
    capturedAt: expect.any(Date) as unknown,
  });
});
test('concurrent capture senders claim each row once', async () => {
  await queue();
  const transport = new FakeMailTransport();
  const results = await Promise.all([
    sendPendingEmails({ transport }),
    sendPendingEmails({ transport }),
  ]);
  expect(results.reduce((sum, result) => sum + (result.captured ?? 0), 0)).toBe(
    1,
  );
  expect(transport.messages).toHaveLength(0);
});
test('send mode still uses redirect, stable Message-ID and configured SMTP Reply-To', async () => {
  Object.assign(config, { EMAIL_DELIVERY: 'send' });
  const row = await queue();
  const transport = new FakeMailTransport();
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 1,
    pending: 0,
    failed: 0,
  });
  expect(transport.messages[0]).toMatchObject({
    to: 'demo@example.test',
    replyTo: 'support@example.test',
    messageId: `<${row.id}@dispatch.local>`,
    text: `Demo: originally for customer@example.test\n\n${row.body}`,
  });
  expect((await testDb.select().from(emails))[0]).toMatchObject({
    status: 'sent',
    capturedAt: null,
    attempts: 1,
    toEmail: 'customer@example.test',
  });
});
