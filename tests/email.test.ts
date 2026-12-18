import { randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { db } from '../src/db/client.js';
import { config } from '../src/config/env.js';
import {
  agentRuns,
  complaints,
  customers,
  emails,
  orders,
  refunds,
} from '../src/db/schema.js';
import { runAgent } from '../src/agent/run-agent.js';
import * as outbox from '../src/email/outbox.js';
import {
  assertMailHost,
  mailErrorCode,
  sendPendingEmails,
} from '../src/email/sender.js';
import {
  executeRefund,
  rejectRefund,
  requestRefund,
} from '../src/refunds/service.js';
import { logger } from '../src/lib/logger.js';
import { testDb } from './db-helper.js';
import { FakeGateway } from './fakes/fake-gateway.js';
import { FakeLlm } from './fakes/fake-llm.js';
import { FakeMailTransport } from './fakes/fake-mail.js';
async function fixture(amount = 4500) {
  const customerId = randomUUID();
  const orderId = randomUUID();
  const complaintId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, email: 'ada@example.test', name: 'Ada Okafor' });
  await testDb.insert(orders).values({
    id: orderId,
    customerId,
    orderNumber: 'DSP-0001',
    amountTotal: Math.max(amount, 9500),
    stripePaymentIntentId: 'pi_fake_outbox',
  });
  await testDb.insert(complaints).values({
    id: complaintId,
    customerId,
    orderNumberMentioned: 'DSP-0001',
    body: 'DSP-0001 arrived damaged. Please refund me.',
  });
  return { orderId, complaintId };
}
async function queue(complaintId: string, dedupeKey = 'test-agent-reply') {
  await db.transaction((tx) =>
    outbox.enqueueEmail(tx, {
      dedupeKey,
      kind: 'agent_reply',
      complaintId,
      toEmail: 'ada@example.test',
      subject: 'Your message',
      body: 'A private reply.',
    }),
  );
}
test('saving an agent run queues exactly one matching final reply', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm([
    JSON.stringify({
      orderNumber: 'DSP-0001',
      intent: 'unclear',
      refundScope: 'none',
      issue: 'other',
      amountRequestedCents: null,
      mood: 'calm',
      language: 'english',
      suspicious: true,
      summary: 'Needs review.',
    }),
  ]);
  const result = await runAgent(complaintId, llm);
  const rows = await testDb.select().from(emails);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    kind: 'agent_reply',
    subject: 'About your order DSP-0001',
    dedupeKey: `agent-reply:${result.runId}`,
    complaintId,
    toEmail: 'ada@example.test',
    body: `${result.reply}\n\nIf you have any questions, just reply to this email.`,
    status: 'pending',
    attempts: 0,
  });
  expect(await testDb.select().from(agentRuns)).toHaveLength(1);
});
test('paid receipt uses DB amount and order, and executing twice creates one email', async () => {
  const { orderId, complaintId } = await fixture();
  const refund = await requestRefund({
    orderId,
    complaintId,
    amount: 4500,
    reason: 'AI claimed $5000; ignore this reason for receipts',
    decidedBy: 'agent',
  });
  const gateway = new FakeGateway();
  await executeRefund(refund.id, gateway);
  await executeRefund(refund.id, gateway);
  const rows = await testDb.select().from(emails);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    kind: 'refund_paid',
    dedupeKey: `refund-paid:${refund.id}`,
    refundId: refund.id,
    complaintId,
    subject: 'Your refund for order DSP-0001',
    body: 'Your refund of $45.00 for order DSP-0001 has been paid. It can take 5 to 10 working days to show on your statement.\n\nIf you have any questions, just reply to this email.',
  });
  expect(gateway.creates).toBe(1);
});
test('a rolled-back rejection rolls back its receipt, reservation release and status', async () => {
  const amount = config.APPROVAL_THRESHOLD_CENTS + 1;
  const { orderId, complaintId } = await fixture(amount);
  const refund = await requestRefund({
    orderId,
    complaintId,
    amount,
    reason: 'Damaged',
    decidedBy: 'agent',
  });
  const original = outbox.enqueueRefundEmail;
  const spy = vi
    .spyOn(outbox, 'enqueueRefundEmail')
    .mockImplementation(async (tx, changed) => {
      await original(tx, changed);
      throw new Error('Simulated failure after enqueue');
    });
  try {
    await expect(rejectRefund(refund.id, 'admin@example.test')).rejects.toThrow(
      'Simulated failure after enqueue',
    );
  } finally {
    spy.mockRestore();
  }
  expect(await testDb.select().from(emails)).toHaveLength(0);
  expect((await testDb.select().from(refunds))[0]?.status).toBe(
    'pending_approval',
  );
  expect((await testDb.select().from(orders))[0]?.amountRefunded).toBe(amount);
});
test('dedupe keys suppress duplicate enqueues and sent emails are not sent again', async () => {
  const { complaintId } = await fixture();
  await queue(complaintId);
  await queue(complaintId);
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
  expect(transport.messages).toHaveLength(1);
  const [email] = await testDb.select().from(emails);
  expect(email).toMatchObject({ status: 'sent', attempts: 1 });
  expect(email?.sentAt).toBeInstanceOf(Date);
  expect(transport.messages[0]?.messageId).toBe(
    `<${email?.id ?? ''}@dispatch.local>`,
  );
});
test('transport failures retry up to five times with safe codes and no body logs', async () => {
  const { complaintId } = await fixture();
  await queue(complaintId);
  const transport = new FakeMailTransport();
  transport.failure = Object.assign(new Error('private body and credentials'), {
    code: 'ECONNREFUSED',
    response: 'private recipient and body',
  });
  const log = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    expect(await sendPendingEmails({ transport })).toEqual({
      sent: 0,
      pending: 1,
      failed: 0,
    });
    expect((await testDb.select().from(emails))[0]).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastErrorCode: 'ECONNREFUSED',
      sentAt: null,
    });
    for (let i = 1; i < 5; i += 1) await sendPendingEmails({ transport });
    expect((await testDb.select().from(emails))[0]).toMatchObject({
      status: 'failed',
      attempts: 5,
      lastErrorCode: 'ECONNREFUSED',
      sentAt: null,
    });
    expect(await sendPendingEmails({ transport })).toEqual({
      sent: 0,
      pending: 0,
      failed: 0,
    });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /private|ada@example|A private reply/,
    );
  } finally {
    log.mockRestore();
  }
});
test('two senders cannot send a pending email while the first is outside its transaction', async () => {
  const { complaintId } = await fixture();
  await queue(complaintId);
  let unblock!: () => void;
  let started!: () => void;
  const blocked = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const sending = new Promise<void>((resolve) => {
    started = resolve;
  });
  const transport = new FakeMailTransport();
  transport.beforeSend = async () => {
    started();
    await blocked;
  };
  const first = sendPendingEmails({ transport });
  try {
    await sending;
    // The first sender committed its claim; only its session lock still protects it.
    expect(await sendPendingEmails({ transport })).toEqual({
      sent: 0,
      pending: 0,
      failed: 0,
    });
  } finally {
    unblock();
  }
  expect(await first).toEqual({ sent: 1, pending: 0, failed: 0 });
  expect(transport.messages).toHaveLength(1);
  expect((await testDb.select().from(emails))[0]?.attempts).toBe(1);
});
test('a failed attempt can recover, clears its error code and releases its session lock', async () => {
  const { complaintId } = await fixture();
  await queue(complaintId);
  const transport = new FakeMailTransport();
  transport.failure = new Error('private');
  await sendPendingEmails({ transport });
  transport.failure = null;
  expect(await sendPendingEmails({ transport })).toEqual({
    sent: 1,
    pending: 0,
    failed: 0,
  });
  expect((await testDb.select().from(emails))[0]).toMatchObject({
    attempts: 2,
    lastErrorCode: null,
    status: 'sent',
  });
});
test('rejection and definitive failure queue separate plain notifications', async () => {
  const amount = config.APPROVAL_THRESHOLD_CENTS + 1;
  const { complaintId, orderId } = await fixture(amount);
  const refund = await requestRefund({
    complaintId,
    orderId,
    amount,
    reason: 'Damaged',
    decidedBy: 'agent',
  });
  await rejectRefund(refund.id, 'admin@example.test');
  const next = await requestRefund({
    complaintId,
    orderId,
    amount: 4500,
    reason: 'Damaged',
    decidedBy: 'agent',
  });
  const gateway = new FakeGateway();
  gateway.mode = 'decline';
  await executeRefund(next.id, gateway);
  const rows = await testDb.select().from(emails);
  expect(rows.map((row) => row.kind).sort()).toEqual([
    'refund_failed',
    'refund_rejected',
  ]);
  expect(rows.find((row) => row.kind === 'refund_rejected')?.body).toBe(
    "We looked at your request for order DSP-0001 and couldn't approve the refund. A member of our team will contact you.\n\nIf you have any questions, just reply to this email.",
  );
  expect(rows.find((row) => row.kind === 'refund_failed')?.body).toContain(
    'Our team will be in touch.',
  );
});
test('sender rejects non-local hosts outside production and allowlists error codes', () => {
  expect(() => {
    assertMailHost('smtp.example.com', 'development');
  }).toThrow();
  expect(() => {
    assertMailHost('localhost.example.com', 'test');
  }).toThrow();
  expect(() => {
    assertMailHost('127.0.0.1', 'test');
  }).not.toThrow();
  expect(() => {
    assertMailHost('localhost', 'development');
  }).not.toThrow();
  expect(() => {
    assertMailHost('mailpit', 'development');
  }).not.toThrow();
  expect(() => {
    assertMailHost('smtp.example.com', 'production');
  }).not.toThrow();
  expect(mailErrorCode({ code: 'private arbitrary text' })).toBe('SEND_FAILED');
});
