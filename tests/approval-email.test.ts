import { randomUUID, createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { db } from '../src/db/client.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  emails,
  orders,
  refunds,
  sessions,
  users,
} from '../src/db/schema.js';
import { config } from '../src/config/env.js';
import { approvalEmail, enqueueApprovalEmails } from '../src/email/approval.js';
import * as outbox from '../src/email/outbox.js';
import { sendPendingEmails } from '../src/email/sender.js';
import { requestRefund } from '../src/refunds/service.js';
import { runAgent } from '../src/agent/run-agent.js';
import { createApp } from '../src/api/app.js';
import { testDb } from './db-helper.js';
import { FakeLlm } from './fakes/fake-llm.js';
import { FakeMailTransport } from './fakes/fake-mail.js';
import { FakeGateway } from './fakes/fake-gateway.js';

const facts = {
  orderNumber: 'DSP-0007',
  intent: 'refund',
  refundScope: 'full',
  amountRequestedCents: null,
  issue: 'damaged',
  mood: 'calm',
  language: 'english',
  suspicious: false,
  summary: 'The monitor arrived cracked.',
};
async function fixture() {
  const customerId = randomUUID(),
    orderId = randomUUID(),
    complaintId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, name: 'Ada Okafor', email: 'ada@customer.test' });
  await testDb.insert(orders).values({
    id: orderId,
    customerId,
    orderNumber: 'DSP-0007',
    amountTotal: 75000,
    stripePaymentIntentId: 'pi_fake_email_approval',
  });
  await testDb.insert(complaints).values({
    id: complaintId,
    customerId,
    orderNumberMentioned: 'DSP-0007',
    body: 'DSP-0007 arrived cracked. Please refund my money. PRIVATE COMPLAINT',
  });
  await testDb.insert(users).values([
    {
      email: 'one@admin.test',
      role: 'admin',
      passwordHash: 'unused-test-hash',
    },
    {
      email: 'two@admin.test',
      role: 'admin',
      passwordHash: 'unused-test-hash',
    },
    {
      email: 'viewer@dispatch.test',
      role: 'viewer',
      passwordHash: 'unused-test-hash',
    },
  ]);
  return { orderId, complaintId };
}
async function pending() {
  const ids = await fixture();
  return requestRefund(
    { ...ids, amount: 75000, reason: 'Damaged', decidedBy: 'agent' },
    { approvalFacts: { issue: 'damaged', summary: facts.summary } },
  );
}

test('pending approval queues one deduplicated text and HTML email per admin, never viewers', async () => {
  const refund = await pending();
  await db.transaction((tx) => enqueueApprovalEmails(tx, refund));
  const rows = await testDb.select().from(emails);
  expect(rows).toHaveLength(2);
  const admins = await testDb
    .select()
    .from(users)
    .where(eq(users.role, 'admin'));
  for (const admin of admins) {
    const email = rows.find((row) => row.toEmail === admin.email);
    expect(email).toMatchObject({
      kind: 'approval_needed',
      dedupeKey: `approval-email:${refund.id}:${admin.id}`,
      subject: 'Approval needed: $750.00 refund for order DSP-0007',
    });
    expect(email?.body).toContain('Customer: Ada\n');
    expect(email?.body).toContain(facts.summary);
    expect(email?.body).toContain('Problem: Damaged');
    expect(email?.body).not.toContain('ada@customer.test');
    expect(email?.body).not.toContain('PRIVATE COMPLAINT');
    expect(email?.html).toContain('Open in Dispatch</a>');
  }
  const transport = new FakeMailTransport();
  await sendPendingEmails({ transport });
  await sendPendingEmails({ transport });
  expect(transport.messages).toHaveLength(2);
  expect(transport.messages[0]?.html).toContain('Open in Dispatch');
});

test('approval HTML escapes every supplied value and omits email addresses', () => {
  const message = approvalEmail(
    {
      firstName: '<Ada>',
      orderNumber: 'DSP-0007<&',
      amount: 75000,
      problem: 'damaged',
      summary: '<script>alert("x")</script> contact ada@customer.test',
      complaintId: randomUUID(),
    },
    config.WEB_ORIGIN,
  );
  expect(message.html).toContain('&lt;Ada&gt;');
  expect(message.html).toContain('DSP-0007&lt;&amp;');
  expect(message.html).toContain(
    '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;',
  );
  expect(message.html).not.toContain('<script>');
  expect(message.body).not.toContain('ada@customer.test');
  expect(message.html).not.toContain('ada@customer.test');
});

test('agent pending request includes the current run summary before the run is saved', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm(
    [JSON.stringify(facts)],
    [
      {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: [
          {
            id: 'approval_call',
            type: 'function',
            function: {
              name: 'request_refund',
              arguments: JSON.stringify({
                orderNumber: 'DSP-0007',
                amountCents: 75000,
                reason: 'Damaged',
              }),
            },
          },
        ],
      },
      {
        role: 'assistant',
        content: 'Your request is under review.',
        refusal: null,
      },
    ],
  );
  await runAgent(complaintId, llm);
  const rows = await testDb
    .select()
    .from(emails)
    .where(eq(emails.kind, 'approval_needed'));
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.body.includes(facts.summary))).toBe(true);
});

test('approval email and refund both roll back when enqueue fails', async () => {
  const { orderId, complaintId } = await fixture();
  const original = outbox.enqueueEmail;
  const spy = vi
    .spyOn(outbox, 'enqueueEmail')
    .mockImplementation(async (tx, input) => {
      await original(tx, input);
      throw new Error('Simulated enqueue failure');
    });
  try {
    await expect(
      requestRefund({
        orderId,
        complaintId,
        amount: 75000,
        reason: 'Damaged',
        decidedBy: 'agent',
      }),
    ).rejects.toThrow('Simulated enqueue failure');
  } finally {
    spy.mockRestore();
  }
  expect(await testDb.select().from(emails)).toHaveLength(0);
  expect(await testDb.select().from(refunds)).toHaveLength(0);
  expect((await testDb.select().from(orders))[0]?.amountRefunded).toBe(0);
});

test('GET of every email URL and approval URL changes no refund, audit, run or outbox state', async () => {
  const refund = await pending();
  const [admin] = await testDb
    .select()
    .from(users)
    .where(eq(users.role, 'admin'));
  if (!admin) throw new Error('Missing fixture admin');
  const token = 'a'.repeat(64);
  await testDb.insert(sessions).values({
    userId: admin.id,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 60000),
  });
  const gateway = new FakeGateway();
  const app = createApp({
    gateway,
    emailTransport: new FakeMailTransport(),
    slack: { webhookUrl: null },
    latestTest: () => Promise.resolve(null),
  });
  const snapshot = async () => ({
    refunds: await testDb.select().from(refunds),
    orders: await testDb.select().from(orders),
    emails: await testDb.select().from(emails),
    audit: await testDb.select().from(auditLog),
    runs: await testDb.select().from(agentRuns),
  });
  const before = await snapshot();
  const rows = await testDb.select().from(emails);
  const urls = rows.flatMap((row) =>
    [...row.body.matchAll(/https?:\/\/[^\s]+/g)].map((match) => match[0]),
  );
  expect(urls.length).toBeGreaterThan(0);
  for (const url of urls) {
    expect(new URL(url).pathname).toBe(`/inbox/${refund.complaintId ?? ''}`);
    for (const cookie of ['', `dispatch_session=${token}`]) {
      await app.request(new URL(url).pathname, { headers: { Cookie: cookie } });
      await app.request(`/api/complaints/${refund.complaintId ?? ''}`, {
        headers: { Cookie: cookie },
      });
      await app.request(`/api/refunds/${refund.id}/approve`, {
        headers: { Cookie: cookie },
      });
      await app.request(`/api/refunds/${refund.id}/reject`, {
        headers: { Cookie: cookie },
      });
    }
  }
  expect(await snapshot()).toEqual(before);
  expect(gateway.calls).toBe(0);
});

test('straight-away approval queues no admin approval email', async () => {
  const { orderId, complaintId } = await fixture();
  await requestRefund({
    orderId,
    complaintId,
    amount: 1000,
    reason: 'Damaged',
    decidedBy: 'agent',
  });
  expect(await testDb.select().from(emails)).toHaveLength(0);
});
