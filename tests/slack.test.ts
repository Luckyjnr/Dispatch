import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { config } from '../src/config/env.js';
import {
  agentRuns,
  customers,
  orders,
  complaints,
  refunds,
  slackNotifications,
  users,
} from '../src/db/schema.js';
import {
  requestRefund,
  approveRefund,
  rejectRefund,
  executeRefund,
} from '../src/refunds/service.js';
import * as outbox from '../src/slack/outbox.js';
import { refundMessage, slackText } from '../src/slack/messages.js';
import { backfillSlackApprovals } from '../src/slack/backfill.js';
import { requeueSkippedSlack } from '../src/slack/requeue.js';
import { sendPendingSlack, retryAfterMs } from '../src/slack/sender.js';
import { logger } from '../src/lib/logger.js';
import { testDb } from './db-helper.js';
import { FakeGateway } from './fakes/fake-gateway.js';
import { FakeSlack } from './fakes/fake-slack.js';
const webhook = 'https://hooks.slack.com/services/fake/test/not-a-real-secret';
const messageInput = {
  amount: 75000,
  customerName: 'Ada Okafor',
  orderNumber: 'DSP-0007',
  problem: 'damaged',
  summary: 'The item arrived with a cracked screen.',
  complaintId: '30000000-0000-4000-8000-000000000007',
  status: 'pending_approval',
  approvedBy: null,
};
async function fixture(amount = config.APPROVAL_THRESHOLD_CENTS + 1) {
  const customerId = randomUUID();
  const orderId = randomUUID();
  const complaintId = randomUUID();
  await testDb.insert(customers).values({
    id: customerId,
    email: `ada-${customerId}@example.test`,
    name: '<!channel> refund me',
  });
  await testDb.insert(orders).values({
    id: orderId,
    customerId,
    orderNumber: `DSP-${orderId}`,
    amountTotal: Math.max(amount, 9500),
    stripePaymentIntentId: `pi_fake_${orderId}`,
  });
  await testDb.insert(complaints).values({
    id: complaintId,
    customerId,
    body: 'Private full complaint must not be in Slack.',
  });
  return {
    orderId,
    complaintId,
    amount,
    reason: 'damaged',
    decidedBy: 'agent' as const,
  };
}
test('pending approval creates one deduped notification; straight approval creates none', async () => {
  const input = await fixture();
  const refund = await requestRefund(input);
  await expect(requestRefund(input)).rejects.toMatchObject({
    code: 'ALREADY_REFUNDED',
  });
  const [row] = await testDb.select().from(slackNotifications);
  expect(await testDb.select().from(slackNotifications)).toHaveLength(1);
  expect(row).toMatchObject({
    refundId: refund.id,
    kind: 'approval_needed',
    dedupeKey: `approval-needed:${refund.id}`,
    status: 'pending',
    attempts: 0,
  });
  const payload = JSON.stringify(row?.payload);
  expect(payload).not.toContain('ada@example.test');
  expect(payload).not.toContain('Private full complaint');
  expect(payload).not.toContain('<!channel>');
  const small = await fixture(1000);
  await requestRefund(small);
  expect(await testDb.select().from(slackNotifications)).toHaveLength(1);
});
test('a request rolled back after enqueue leaves neither a refund nor a notification', async () => {
  const input = await fixture();
  const original = outbox.enqueueRefundSlack;
  const spy = vi
    .spyOn(outbox, 'enqueueRefundSlack')
    .mockImplementation(async (...args) => {
      await original(...args);
      throw new Error('Rollback after enqueue');
    });
  try {
    await expect(requestRefund(input)).rejects.toThrow(
      'Rollback after enqueue',
    );
  } finally {
    spy.mockRestore();
  }
  expect(await testDb.select().from(slackNotifications)).toHaveLength(0);
  expect(await testDb.select().from(refunds)).toHaveLength(0);
  expect((await testDb.select().from(orders))[0]?.amountRefunded).toBe(0);
});
test('messages escape mentions, redact addresses, bound every text field, and link to the complaint', () => {
  const message = refundMessage(
    'approval_needed',
    {
      ...messageInput,
      customerName: '<!channel> refund me & <@U123>',
      summary: `ada@example.test missing part ${'x'.repeat(500)}`,
    },
    'https://dispatch.example',
  );
  const json = JSON.stringify(message);
  expect(json).toContain('&lt;!channel&gt;');
  expect(json).toContain('&amp;');
  expect(json).not.toContain('<!channel>');
  expect(json).not.toContain('<@U123>');
  expect(json).not.toMatch(/ada@example/);
  expect(message.text.length).toBeLessThanOrEqual(200);
  for (const block of message.blocks) {
    if (block.type === 'header') {
      expect(block.text.text).toBe('$750.00 refund waiting for approval');
      expect(block.text.text.length).toBeLessThanOrEqual(200);
    }
    if (block.type === 'section')
      for (const field of block.fields) {
        expect(field.text.length).toBeLessThanOrEqual(200);
        expect(field.verbatim).toBe(true);
      }
    if (block.type === 'actions')
      expect(block.elements[0]).toMatchObject({
        text: { text: 'Review in Dispatch' },
        url: `https://dispatch.example/inbox/${messageInput.complaintId}`,
      });
  }
  expect(json).toContain('Damaged');
  expect(json).not.toContain('missing_part');
  expect(slackText('a'.repeat(500))).toHaveLength(200);
  expect(slackText('&'.repeat(500))).not.toMatch(/&(?:a|am|amp)?…$/);
});
test('approved message says Paid once only for succeeded, and identifies the approving account without its email', () => {
  const paid = refundMessage(
    'refund_approved',
    { ...messageInput, status: 'succeeded', approvedBy: 'Noah L.' },
    'https://dispatch.example',
  );
  expect(paid.text).toContain('Paid once');
  expect(paid.text).toContain('Approved by Noah L.');
  expect(JSON.stringify(paid)).not.toContain('@');
  for (const status of ['approved', 'processing', 'failed']) {
    const message = refundMessage(
      'refund_approved',
      { ...messageInput, status, approvedBy: 'Noah L.' },
      'https://dispatch.example',
    );
    expect(message.text).toContain('Payment in progress');
    expect(message.text).not.toContain('Paid once');
  }
});
test('sender posts each notification once, and refreshes the approval after payout', async () => {
  await testDb
    .insert(users)
    .values({
      email: 'noah@example.test',
      displayName: 'Noah L.',
      role: 'admin',
      passwordHash: 'unused-test-hash',
    });
  const refund = await requestRefund(await fixture());
  await approveRefund(refund.id, 'noah@example.test');
  await executeRefund(refund.id, new FakeGateway());
  const http = new FakeSlack();
  const options = { webhookUrl: webhook, post: http.post };
  expect(await sendPendingSlack(options)).toEqual({
    sent: 2,
    pending: 0,
    failed: 0,
    notConfigured: false,
  });
  expect(await sendPendingSlack(options)).toEqual({
    sent: 0,
    pending: 0,
    failed: 0,
    notConfigured: false,
  });
  expect(http.messages).toHaveLength(2);
  const [approved] = await testDb
    .select()
    .from(slackNotifications)
    .where(eq(slackNotifications.kind, 'refund_approved'));
  expect(JSON.stringify(approved?.payload)).toContain('Paid once');
  expect(JSON.stringify(approved?.payload)).toContain('Approved by Noah L.');
});
test('429 respects bounded retry-after and leaves pending until the fifth failure', async () => {
  await requestRefund(await fixture());
  const http = new FakeSlack();
  http.status = 429;
  http.retryAfter = '60';
  const wait = vi
    .fn<(ms: number) => Promise<void>>()
    .mockResolvedValue(undefined);
  const options = {
    webhookUrl: webhook,
    post: http.post,
    wait,
    scriptRun: true,
  };
  const log = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    expect(await sendPendingSlack(options)).toMatchObject({ pending: 1 });
    expect(wait).toHaveBeenCalledWith(60000);
    expect((await testDb.select().from(slackNotifications))[0]).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastErrorCode: 'SLACK_HTTP_429',
      sentAt: null,
    });
    for (let i = 1; i < 5; i += 1) await sendPendingSlack(options);
    expect((await testDb.select().from(slackNotifications))[0]).toMatchObject({
      status: 'failed',
      attempts: 5,
    });
    expect(await sendPendingSlack(options)).toMatchObject({
      sent: 0,
      failed: 0,
      pending: 0,
    });
    expect(http.messages).toHaveLength(5);
    expect(JSON.stringify(log.mock.calls)).not.toContain(webhook);
  } finally {
    log.mockRestore();
  }
});
test('missing webhook preserves pending rows until a webhook is configured', async () => {
  await requestRefund(await fixture());
  const http = new FakeSlack();
  const before = await testDb.select().from(slackNotifications);
  const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
  try {
    expect(
      await sendPendingSlack({ webhookUrl: null, post: http.post }),
    ).toEqual({ sent: 0, pending: 0, failed: 0, notConfigured: true });
    expect(info).toHaveBeenCalledExactlyOnceWith('Slack not set up');
  } finally {
    info.mockRestore();
  }
  expect(http.messages).toHaveLength(0);
  expect(await testDb.select().from(slackNotifications)).toEqual(before);
  expect(
    await sendPendingSlack({ webhookUrl: webhook, post: http.post }),
  ).toMatchObject({ sent: 1, notConfigured: false });
});
test('only refunds that needed approval produce a payment_failed notification', async () => {
  const large = await requestRefund(await fixture());
  await approveRefund(large.id, 'admin@example.test');
  const gateway = new FakeGateway();
  gateway.mode = 'decline';
  await executeRefund(large.id, gateway);
  const small = await requestRefund(await fixture(1000));
  await executeRefund(small.id, gateway);
  const failures = await testDb
    .select()
    .from(slackNotifications)
    .where(eq(slackNotifications.kind, 'payment_failed'));
  expect(failures).toHaveLength(1);
  expect(failures[0]?.refundId).toBe(large.id);
});
test('rejection queues its notification in the same transaction', async () => {
  const refund = await requestRefund(await fixture());
  await rejectRefund(refund.id, 'admin@example.test');
  expect(
    (await testDb.select().from(slackNotifications))
      .map((row) => row.kind)
      .sort(),
  ).toEqual(['approval_needed', 'refund_rejected']);
});
test.each([
  [
    Object.assign(new DOMException('private webhook URL', 'TimeoutError'), {
      cause: { code: 'ENOTFOUND' },
    }),
    'SLACK_TIMEOUT',
  ],
  [new Error('private webhook URL'), 'SLACK_NETWORK'],
])('network failures save only safe codes', async (error, code) => {
  await requestRefund(await fixture());
  const http = new FakeSlack();
  http.failure = error;
  const log = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  try {
    await sendPendingSlack({ webhookUrl: webhook, post: http.post });
    expect(
      (await testDb.select().from(slackNotifications))[0]?.lastErrorCode,
    ).toBe(code);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(
      /private webhook|https:\/\/hooks/,
    );
    if (code === 'SLACK_TIMEOUT')
      expect(JSON.stringify(log.mock.calls)).not.toContain('causeCode');
  } finally {
    log.mockRestore();
  }
});
test('concurrent senders cannot post an actively claimed notification twice', async () => {
  await requestRefund(await fixture());
  const http = new FakeSlack();
  let release!: () => void;
  let started!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const active = new Promise<void>((resolve) => {
    started = resolve;
  });
  http.beforePost = async () => {
    started();
    await blocked;
  };
  const options = { webhookUrl: webhook, post: http.post };
  const first = sendPendingSlack(options);
  try {
    await active;
    expect(await sendPendingSlack(options)).toMatchObject({
      sent: 0,
      pending: 0,
    });
  } finally {
    release();
  }
  expect(await first).toMatchObject({ sent: 1 });
  expect(http.messages).toHaveLength(1);
});
test('retry-after handles seconds, missing/invalid headers and HTTP dates', () => {
  expect(retryAfterMs('3')).toBe(3000);
  expect(retryAfterMs(null)).toBe(1000);
  expect(retryAfterMs('nonsense')).toBe(1000);
  expect(retryAfterMs(new Date(15000).toUTCString(), 10000)).toBe(5000);
});

test.each([302, 400, 500])(
  'HTTP %s is recorded without following redirects or reading response bodies',
  async (status) => {
    await requestRefund(await fixture());
    const http = new FakeSlack();
    http.status = status;
    await sendPendingSlack({ webhookUrl: webhook, post: http.post });
    expect((await testDb.select().from(slackNotifications))[0]).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastErrorCode: `SLACK_HTTP_${String(status)}`,
    });
  },
);

test('a first-row 429 stops the batch and unposted claims retain zero attempts', async () => {
  const first = await requestRefund(await fixture());
  await requestRefund(await fixture());
  await testDb
    .update(slackNotifications)
    .set({ createdAt: new Date('2020-01-01') })
    .where(eq(slackNotifications.refundId, first.id));
  const http = new FakeSlack();
  http.status = 429;
  http.retryAfter = '60';
  const wait = vi
    .fn<(ms: number) => Promise<void>>()
    .mockResolvedValue(undefined);
  await sendPendingSlack({
    webhookUrl: webhook,
    post: http.post,
    wait,
    maxWaitMs: 0,
  });
  expect(http.messages).toHaveLength(1);
  expect(wait).not.toHaveBeenCalled();
  const rows = await testDb
    .select()
    .from(slackNotifications)
    .orderBy(slackNotifications.createdAt);
  expect(rows[0]).toMatchObject({
    status: 'pending',
    attempts: 1,
    lastErrorCode: 'SLACK_HTTP_429',
  });
  expect(rows[1]).toMatchObject({
    status: 'pending',
    attempts: 0,
    lastErrorCode: null,
  });
});
test('claims alone do not consume attempts when payload building fails', async () => {
  await requestRefund(await fixture());
  const http = new FakeSlack();
  const spy = vi
    .spyOn(outbox, 'currentRefundMessage')
    .mockRejectedValueOnce(new Error('Simulated read failure'));
  try {
    await expect(
      sendPendingSlack({ webhookUrl: webhook, post: http.post }),
    ).rejects.toThrow('Simulated read failure');
  } finally {
    spy.mockRestore();
  }
  expect(http.messages).toHaveLength(0);
  expect((await testDb.select().from(slackNotifications))[0]).toMatchObject({
    status: 'pending',
    attempts: 0,
  });
  expect(
    await sendPendingSlack({ webhookUrl: webhook, post: http.post }),
  ).toMatchObject({ sent: 1 });
});
test('requeue resets skipped rows and leaves failed rows alone', async () => {
  const skipped = await requestRefund(await fixture());
  const failed = await requestRefund(await fixture());
  await testDb
    .update(slackNotifications)
    .set({ status: 'skipped', attempts: 3, lastErrorCode: 'SLACK_HTTP_500' })
    .where(eq(slackNotifications.refundId, skipped.id));
  await testDb
    .update(slackNotifications)
    .set({ status: 'failed', attempts: 5, lastErrorCode: 'SLACK_HTTP_500' })
    .where(eq(slackNotifications.refundId, failed.id));
  expect(await requeueSkippedSlack()).toBe(1);
  expect(
    (
      await testDb
        .select()
        .from(slackNotifications)
        .where(eq(slackNotifications.refundId, skipped.id))
    )[0],
  ).toMatchObject({ status: 'pending', attempts: 0, lastErrorCode: null });
  expect(
    (
      await testDb
        .select()
        .from(slackNotifications)
        .where(eq(slackNotifications.refundId, failed.id))
    )[0],
  ).toMatchObject({
    status: 'failed',
    attempts: 5,
    lastErrorCode: 'SLACK_HTTP_500',
  });
});
test.each([
  { scriptRun: true, maxWaitMs: 1000 },
  { scriptRun: false, maxWaitMs: 60000 },
])(
  'does not wait outside script mode or beyond the budget: %j',
  async (options) => {
    await requestRefund(await fixture());
    const http = new FakeSlack();
    http.status = 429;
    http.retryAfter = '2';
    const wait = vi
      .fn<(ms: number) => Promise<void>>()
      .mockResolvedValue(undefined);
    await sendPendingSlack({
      ...options,
      webhookUrl: webhook,
      post: http.post,
      wait,
    });
    expect(wait).not.toHaveBeenCalled();
    expect(http.messages).toHaveLength(1);
  },
);

test('backfill queues two already-waiting refunds once and ignores straight approvals', async () => {
  const first = await requestRefund(await fixture());
  const second = await requestRefund(await fixture());
  await requestRefund(await fixture(1000));
  // Simulate refunds created before the notification producer existed.
  await testDb.delete(slackNotifications);
  expect(await backfillSlackApprovals()).toBe(2);
  const rows = await testDb
    .select()
    .from(slackNotifications)
    .orderBy(slackNotifications.refundId);
  expect(rows).toHaveLength(2);
  expect(rows.map((row) => row.dedupeKey).sort()).toEqual(
    [`approval-needed:${first.id}`, `approval-needed:${second.id}`].sort(),
  );
  expect(rows.every((row) => row.kind === 'approval_needed')).toBe(true);
  expect(await backfillSlackApprovals()).toBe(0);
  expect(
    await testDb
      .select()
      .from(slackNotifications)
      .orderBy(slackNotifications.refundId),
  ).toEqual(rows);
});

test.each([null, '', '   ', 'Damaged', ' damaged '])(
  'omits Reason when summary is absent or repeats the problem: %s',
  (summary) => {
    const message = refundMessage(
      'approval_needed',
      { ...messageInput, summary },
      'https://dispatch.example',
    );
    expect(JSON.stringify(message)).not.toContain('*Reason*');
  },
);
test('Reason escapes the summary, collapses whitespace and caps it at 120 characters', () => {
  const message = refundMessage(
    'approval_needed',
    {
      ...messageInput,
      summary: `<!channel> cracked & shattered\n${'x'.repeat(200)}`,
    },
    'https://dispatch.example',
  );
  const fields = message.blocks.flatMap((block) =>
    block.type === 'section' ? block.fields : [],
  );
  const reason = fields
    .find((field) => field.text.startsWith('*Reason*\n'))
    ?.text.slice('*Reason*\n'.length);
  expect(reason).toContain('&lt;!channel&gt; cracked &amp; shattered ');
  expect(reason).toHaveLength(120);
  expect(reason).not.toContain('\n');
});
test('sender gets the summary from the latest run, not the refund reason or an older run', async () => {
  const input = await fixture();
  await testDb.insert(agentRuns).values({
    complaintId: input.complaintId,
    facts: { issue: 'damaged', summary: 'Old summary.' },
    createdAt: new Date('2020-01-01'),
  });
  await requestRefund(input);
  await testDb.insert(agentRuns).values({
    complaintId: input.complaintId,
    facts: { issue: 'damaged', summary: 'The screen arrived shattered.' },
  });
  const http = new FakeSlack();
  await sendPendingSlack({ webhookUrl: webhook, post: http.post });
  const payload = JSON.stringify(http.messages);
  expect(payload).toContain('*Reason*\\nThe screen arrived shattered.');
  expect(payload).not.toContain('Old summary.');
});
test.each([
  ['ENOTFOUND', 'SLACK_NETWORK_ENOTFOUND'],
  ['private message or URL', 'SLACK_NETWORK'],
  ['X'.repeat(41), 'SLACK_NETWORK'],
])(
  'network cause %s is filtered before logging and storing',
  async (cause, storedCode) => {
    await requestRefund(await fixture());
    const post = vi
      .fn()
      .mockRejectedValue(
        new TypeError('fetch failed', { cause: { code: cause } }),
      );
    const log = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    try {
      await sendPendingSlack({ webhookUrl: webhook, post });
      const [notification] = await testDb.select().from(slackNotifications);
      expect(notification).toMatchObject({
        status: 'pending',
        attempts: 1,
        lastErrorCode: storedCode,
      });
      expect(log).toHaveBeenCalledExactlyOnceWith(
        {
          err: {
            code: 'SLACK_NETWORK',
            ...(cause === 'ENOTFOUND' ? { causeCode: cause } : {}),
          },
          notificationId: notification?.id,
        },
        'Slack notification could not be posted',
      );
      expect(JSON.stringify(log.mock.calls)).not.toMatch(
        /fetch failed|https:\/\/hooks|private message/,
      );
    } finally {
      log.mockRestore();
    }
  },
);
