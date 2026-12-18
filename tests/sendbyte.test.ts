import { demoBanner } from '../src/email/html.js';
import { randomUUID } from 'node:crypto';
import { config } from '../src/config/env.js';
import { afterEach, expect, test, vi } from 'vitest';
import {
  SendByteTransport,
  SendByteTransportError,
} from '../src/email/sendbyte.js';
import { redirectEmail } from '../src/email/delivery.js';
import { mailErrorCode, sendPendingEmails } from '../src/email/sender.js';
import type { EmailMessage } from '../src/email/sender.js';
import { emails } from '../src/db/schema.js';
import { testDb } from './db-helper.js';
import { FakeMailTransport } from './fakes/fake-mail.js';

vi.mock('../src/config/env.js', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../src/config/env.js')>();
  return {
    ...original,
    config: { ...original.config, MAIL_REDIRECT_TO: 'demo@example.test' },
  };
});

const message: EmailMessage = {
  from: 'Dispatch <refunds@dispatch.local>',
  to: 'customer@example.test',
  subject: 'Your refund',
  text: 'Hello <customer> & thanks.',
  messageId: '<test-email@dispatch.local>',
};
afterEach(() => {
  vi.useRealTimers();
});
function requestBody(init: RequestInit | undefined): unknown {
  if (typeof init?.body !== 'string')
    throw new Error('Expected a JSON request body');
  return JSON.parse(init.body) as unknown;
}

const response = (status = 201, code?: string) =>
  new Response(
    JSON.stringify(
      code
        ? {
            error: {
              code,
              message: 'Private recipient and email content',
              docs_url: 'https://private.example',
            },
          }
        : { id: 'email_test_123', status: 'queued' },
    ),
    { status },
  );

test('SDK sends confirmed request fields, escaped HTML, plain text, and stable idempotency key', async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockImplementation(() => Promise.resolve(response()));
  const transport = new SendByteTransport('sk_test_fake', http);
  await transport.sendMail(message);
  await transport.sendMail(message);
  expect(http).toHaveBeenCalledTimes(2);
  for (const [url, init] of http.mock.calls) {
    expect(url).toBe('https://api.sendbyte.africa/v1/emails');
    expect(init?.method).toBe('POST');
    expect(requestBody(init)).toEqual({
      from: message.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: '<pre>Hello &lt;customer&gt; &amp; thanks.</pre>',
      idempotency_key: message.messageId,
    });
  }
});
test.each([
  [401, 'unauthorized', 'SENDBYTE_AUTH'],
  [403, 'forbidden', 'SENDBYTE_AUTH'],
  [403, 'domain_not_verified', 'SENDBYTE_DOMAIN_NOT_VERIFIED'],
  [422, 'domain_not_verified', 'SENDBYTE_DOMAIN_NOT_VERIFIED'],
  [429, 'rate_limit_exceeded', 'SENDBYTE_RATE_LIMITED'],
  [400, 'validation_error', 'SENDBYTE_BAD_REQUEST'],
  [409, 'idempotency_conflict', 'SENDBYTE_IDEMPOTENCY_CONFLICT'],
  [503, 'unavailable', 'SENDBYTE_SERVER'],
] as const)(
  'HTTP %s maps to safe code only',
  async (status, code, expected) => {
    const http = vi
      .fn<typeof fetch>()
      .mockResolvedValue(response(status, code));
    const error: unknown = await new SendByteTransport('sk_test_fake', http)
      .sendMail(message)
      .catch((err: unknown) => err);
    expect(mailErrorCode(error)).toBe(expected);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(expected);
    expect(JSON.stringify(error)).not.toContain('Private');
    expect(http).toHaveBeenCalledTimes(1);
  },
);
test('network failures discard raw error data', async () => {
  const http = vi
    .fn<typeof fetch>()
    .mockRejectedValue(new Error('Private key and recipient'));
  await expect(
    new SendByteTransport('sk_test_fake', http).sendMail(message),
  ).rejects.toMatchObject({
    code: 'SENDBYTE_NETWORK',
    message: 'SENDBYTE_NETWORK',
  });
});
test('request timeout is bounded and aborts the HTTP request', async () => {
  vi.useFakeTimers();
  const http = vi
    .fn<typeof fetch>()
    .mockImplementation(() => new Promise(() => undefined));
  const promise = new SendByteTransport('sk_test_fake', http, 1000).sendMail(
    message,
  );
  const assertion = expect(promise).rejects.toMatchObject({
    code: 'ETIMEDOUT',
  });
  await vi.advanceTimersByTimeAsync(1000);
  await assertion;
  expect(http.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
test.each([
  new Response('not JSON', { status: 200 }),
  new Response('{}', { status: 201 }),
  new Response('{"id":"private@example.test"}', { status: 201 }),
])('invalid success response has a safe code', async (res) => {
  await expect(
    new SendByteTransport(
      'sk_test_fake',
      vi.fn<typeof fetch>().mockResolvedValue(res),
    ).sendMail(message),
  ).rejects.toMatchObject({ code: 'SENDBYTE_INVALID_RESPONSE' });
});
test('redirect is shared by both transports and escapes the original recipient in HTML', () => {
  const original = {
    ...message,
    to: 'Ada <ada@example.test>',
    html: '<p>Original body</p>',
  };
  const redirected = redirectEmail(original, 'demo@example.test');
  expect(redirected.to).toBe('demo@example.test');
  expect(redirected.text).toBe(
    `Demo: originally for Ada <ada@example.test>\n\n${message.text}`,
  );
  expect(redirected.html).toBe(
    `${demoBanner('Demo: originally for Ada <ada@example.test>')}\n<p>Original body</p>`,
  );
  expect(redirected.messageId).toBe(original.messageId);
  expect(original.to).toBe('Ada <ada@example.test>');
  expect(redirectEmail(original, '')).toBe(original);
  expect(redirectEmail(original)).toBe(original);
});
test('outbox retry keeps the same key, saves provider id, and does not overwrite stored recipient', async () => {
  const id = randomUUID();
  await testDb.insert(emails).values({
    id,
    dedupeKey: 'sendbyte-test',
    kind: 'agent_reply',
    toEmail: message.to,
    subject: message.subject,
    body: message.text,
  });
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(503, 'unavailable'))
    .mockResolvedValueOnce(response());
  const transport = new SendByteTransport('sk_test_fake', http);
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 0,
    pending: 1,
    failed: 0,
  });
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 1,
    pending: 0,
    failed: 0,
  });
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 0,
    pending: 0,
    failed: 0,
  });
  expect(http).toHaveBeenCalledTimes(2);
  for (const [, init] of http.mock.calls)
    expect(requestBody(init)).toMatchObject({
      idempotency_key: `<${id}@dispatch.local>`,
      to: 'demo@example.test',
      text: `Demo: originally for ${message.to}\n\n${message.text}`,
    });
  expect(await testDb.select().from(emails)).toMatchObject([
    {
      providerId: 'email_test_123',
      toEmail: message.to,
      status: 'sent',
      attempts: 2,
    },
  ]);
});

test('SMTP still sends once with its stable Message-ID and the shared redirect', async () => {
  const id = randomUUID();
  await testDb.insert(emails).values({
    id,
    dedupeKey: 'smtp-redirect',
    kind: 'agent_reply',
    toEmail: message.to,
    subject: message.subject,
    body: message.text,
    html: '<p>Original body</p>',
  });
  const transport = new FakeMailTransport();
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 1,
    pending: 0,
    failed: 0,
  });
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 0,
    pending: 0,
    failed: 0,
  });
  expect(transport.messages).toEqual([
    {
      ...message,
      from: config.MAIL_FROM,
      to: 'demo@example.test',
      text: `Demo: originally for ${message.to}\n\n${message.text}`,
      html: `${demoBanner(`Demo: originally for ${message.to}`)}\n<p>Original body</p>`,
      messageId: `<${id}@dispatch.local>`,
    },
  ]);
  expect(await testDb.select().from(emails)).toMatchObject([
    { toEmail: message.to, providerId: null, status: 'sent', attempts: 1 },
  ]);
});

test.each([
  [401, 'unauthorized', 'SENDBYTE_AUTH'],
  [422, 'domain_not_verified', 'SENDBYTE_DOMAIN_NOT_VERIFIED'],
  [400, 'validation_error', 'SENDBYTE_BAD_REQUEST'],
  [409, 'idempotency_conflict', 'SENDBYTE_IDEMPOTENCY_CONFLICT'],
] as const)(
  'permanent SendByte error %s fails immediately and is never retried',
  async (status, providerCode, code) => {
    await testDb.insert(emails).values({
      dedupeKey: 'permanent',
      kind: 'agent_reply',
      toEmail: message.to,
      subject: message.subject,
      body: message.text,
    });
    const http = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(response(status, providerCode)),
      );
    const transport = new SendByteTransport('sk_test_fake', http);
    expect(await sendPendingEmails({ transport })).toEqual({
      sent: 0,
      pending: 0,
      failed: 1,
    });
    expect(await sendPendingEmails({ transport })).toEqual({
      sent: 0,
      pending: 0,
      failed: 0,
    });
    expect(http).toHaveBeenCalledTimes(1);
    expect(await testDb.select().from(emails)).toMatchObject([
      { status: 'failed', attempts: 1, lastErrorCode: code },
    ]);
  },
);
test.each([
  'SENDBYTE_RATE_LIMITED',
  'SENDBYTE_SERVER',
  'SENDBYTE_NETWORK',
  'ETIMEDOUT',
] as const)(
  'transient error %s keeps the normal five-attempt retry limit',
  async (code) => {
    await testDb.insert(emails).values({
      dedupeKey: 'transient',
      kind: 'agent_reply',
      toEmail: message.to,
      subject: message.subject,
      body: message.text,
    });
    const sendMail = vi
      .fn()
      .mockRejectedValue(new SendByteTransportError(code));
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(await sendPendingEmails({ transport: { sendMail } })).toEqual({
        sent: 0,
        pending: attempt < 5 ? 1 : 0,
        failed: attempt === 5 ? 1 : 0,
      });
      expect(await testDb.select().from(emails)).toMatchObject([
        {
          status: attempt < 5 ? 'pending' : 'failed',
          attempts: attempt,
          lastErrorCode: code,
        },
      ]);
    }
    expect(await sendPendingEmails({ transport: { sendMail } })).toEqual({
      sent: 0,
      pending: 0,
      failed: 0,
    });
    expect(sendMail).toHaveBeenCalledTimes(5);
  },
);

test('SendByte uses the SDK reply_to field without changing idempotency', async () => {
  const http = vi.fn<typeof fetch>().mockResolvedValue(response());
  await new SendByteTransport('sk_test_fake', http).sendMail({
    ...message,
    replyTo: 'support@example.test',
  });
  expect(requestBody(http.mock.calls[0]?.[1])).toMatchObject({
    reply_to: 'support@example.test',
    idempotency_key: message.messageId,
  });
});
