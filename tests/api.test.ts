import { z } from 'zod';
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vitest';
import { createApp } from '../src/api/app.js';
import { config } from '../src/config/env.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  agentRuns,
  auditLog,
  complaints,
  orders,
  refunds,
  sessions,
  slackNotifications,
  users,
} from '../src/db/schema.js';
import { requestRefund } from '../src/refunds/service.js';
import { runAgent } from '../src/agent/run-agent.js';
import { verifyPassword } from '../src/auth/passwords.js';
import { logger } from '../src/lib/logger.js';
import { testDb } from './db-helper.js';
import { FakeSlack } from './fakes/fake-slack.js';
import { FakeMailTransport } from './fakes/fake-mail.js';
import { FakeGateway } from './fakes/fake-gateway.js';
import { FakeLlm } from './fakes/fake-llm.js';

let gateway: FakeGateway;
let emailTransport: FakeMailTransport;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  await seedDatabase();
  gateway = new FakeGateway();
  emailTransport = new FakeMailTransport();
  // Tests never inspect actual holdout files or use a real payment gateway.
  app = createApp({
    gateway,
    emailTransport,
    slack: { webhookUrl: null },
    latestTest: () => Promise.resolve(null),
  });
});
function post(
  path: string,
  body: unknown = {},
  cookie = '',
  origin = config.WEB_ORIGIN,
) {
  return app.request(path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });
}
async function signIn(viewer = false) {
  const response = await post('/api/auth/login', {
    email: viewer ? 'demo@dispatch.local' : config.ADMIN_EMAIL,
    password: viewer ? 'dispatch-demo' : config.ADMIN_PASSWORD,
  });
  expect(response.status).toBe(200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('Login did not set a cookie');
  return cookie;
}
async function pending() {
  const [order] = await testDb
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, 'DSP-0008'));
  if (!order) throw new Error('Missing seed order');
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .where(eq(complaints.customerId, order.customerId));
  return requestRefund({
    orderId: order.id,
    amount: config.APPROVAL_THRESHOLD_CENTS + 1,
    reason: 'Damaged item\nPlease review',
    decidedBy: 'agent',
    complaintId: complaint?.id,
  });
}

test('right login sets a protected cookie and stores only the session token hash; wrong credentials match', async () => {
  const response = await post('/api/auth/login', {
    email: config.ADMIN_EMAIL,
    password: config.ADMIN_PASSWORD,
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    displayName: config.ADMIN_DISPLAY_NAME,
    role: 'admin',
  });
  const header = response.headers.get('set-cookie') ?? '';
  expect(header).toContain('HttpOnly');
  expect(header).toContain('SameSite=Lax');
  expect(header).toContain('Path=/');
  expect(header).toContain('Max-Age=604800');
  const token = header.split(';')[0]?.split('=')[1] ?? '';
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  const [session] = await testDb.select().from(sessions);
  expect(session?.tokenHash).toBe(
    createHash('sha256').update(token).digest('hex'),
  );
  expect(session?.tokenHash).not.toBe(token);
  const wrong = await post('/api/auth/login', {
    email: config.ADMIN_EMAIL,
    password: 'wrong-password',
  });
  const missing = await post('/api/auth/login', {
    email: 'unknown@example.com',
    password: 'wrong-password',
  });
  expect(wrong.status).toBe(401);
  expect(missing.status).toBe(401);
  expect(await wrong.json()).toEqual(await missing.json());
});

test('me requires a live session, logout revokes it, and expired sessions cannot authenticate', async () => {
  expect((await app.request('/api/me')).status).toBe(401);
  const cookie = await signIn();
  expect(
    await (
      await app.request('/api/me', { headers: { Cookie: cookie } })
    ).json(),
  ).toEqual({
    email: config.ADMIN_EMAIL,
    displayName: config.ADMIN_DISPLAY_NAME,
    role: 'admin',
  });
  expect((await post('/api/auth/logout', {}, cookie)).status).toBe(200);
  expect(await testDb.select().from(sessions)).toHaveLength(0);
  expect(
    (await app.request('/api/me', { headers: { Cookie: cookie } })).status,
  ).toBe(401);
  const expiredCookie = await signIn();
  await testDb.update(sessions).set({ expiresAt: new Date(0) });
  expect(
    (await app.request('/api/me', { headers: { Cookie: expiredCookie } }))
      .status,
  ).toBe(401);
});

test('viewer cannot approve; admin approves and pays once with the email recorded in row and audit', async () => {
  const refund = await pending();
  const viewer = await signIn(true);
  expect(
    (await post(`/api/refunds/${refund.id}/approve`, {}, viewer)).status,
  ).toBe(403);
  expect(gateway.calls).toBe(0);
  const admin = await signIn();
  const response = await post(`/api/refunds/${refund.id}/approve`, {}, admin);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'succeeded' });
  expect(gateway.calls).toBe(1);
  expect(emailTransport.messages).toHaveLength(2);
  const [stored] = await testDb
    .select()
    .from(refunds)
    .where(eq(refunds.id, refund.id));
  expect(stored?.approvedBy).toBe(config.ADMIN_EMAIL);
  expect(stored?.approvedAt).toBeInstanceOf(Date);
  const decided = await app.request(
    `/api/complaints/${refund.complaintId ?? ''}`,
    { headers: { Cookie: admin } },
  );
  expect(await decided.json()).toMatchObject({
    refund: {
      approvedBy: config.ADMIN_DISPLAY_NAME,
      approvedAt: stored?.approvedAt?.toISOString(),
    },
  });
  const [audit] = await testDb
    .select()
    .from(auditLog)
    .where(
      and(
        eq(auditLog.entityId, refund.id),
        eq(auditLog.action, 'refund.approved'),
      ),
    );
  expect(audit?.data).toMatchObject({ approved_by: config.ADMIN_EMAIL });
  const again = await post(`/api/refunds/${refund.id}/approve`, {}, admin);
  expect(again.status).toBe(409);
  expect(await again.json()).toMatchObject({
    error: {
      code: 'INVALID_STATUS',
      message: `Already approved by ${config.ADMIN_DISPLAY_NAME}`,
    },
  });
  expect(gateway.calls).toBe(1);
});

test('reject releases the reservation and never calls the gateway', async () => {
  const refund = await pending();
  const cookie = await signIn();
  const response = await post(`/api/refunds/${refund.id}/reject`, {}, cookie);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'rejected' });
  const [order] = await testDb
    .select()
    .from(orders)
    .where(eq(orders.id, refund.orderId));
  expect(order?.amountRefunded).toBe(0);
  expect(gateway.calls).toBe(0);
  const [decided] = await testDb
    .select()
    .from(refunds)
    .where(eq(refunds.id, refund.id));
  expect(decided?.rejectedBy).toBe(config.ADMIN_EMAIL);
  expect(decided?.rejectedAt).toBeInstanceOf(Date);
  const stale = await post(`/api/refunds/${refund.id}/approve`, {}, cookie);
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { message: `Already rejected by ${config.ADMIN_DISPLAY_NAME}` },
  });
  const detail = await app.request(
    `/api/complaints/${refund.complaintId ?? ''}`,
    {
      headers: { Cookie: cookie },
    },
  );
  expect(await detail.json()).toMatchObject({
    refund: {
      rejectedBy: config.ADMIN_DISPLAY_NAME,
      rejectedAt: decided?.rejectedAt?.toISOString(),
    },
  });

  expect(
    (await post(`/api/refunds/${refund.id}/reject`, {}, cookie)).status,
  ).toBe(409);
});

test('wrong or missing Origin is rejected and JSON is required', async () => {
  const credentials = {
    email: config.ADMIN_EMAIL,
    password: config.ADMIN_PASSWORD,
  };
  expect(
    (await post('/api/auth/login', credentials, '', 'https://other.invalid'))
      .status,
  ).toBe(403);
  expect(
    (
      await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await app.request('/api/auth/login', {
        method: 'POST',
        headers: { Origin: config.WEB_ORIGIN },
        body: '{}',
      })
    ).status,
  ).toBe(415);
  const response = await post('/api/auth/login', credentials);
  expect(response.headers.get('access-control-allow-origin')).toBe(
    config.WEB_ORIGIN,
  );
  expect(response.headers.get('access-control-allow-credentials')).toBe('true');
});

test('summary uses seeded amounts and latest run per complaint; fake LLM uses no real service', async () => {
  const refund = await pending();
  const llm = new FakeLlm([
    JSON.stringify({
      orderNumber: null,
      intent: 'unclear',
      refundScope: 'none',
      amountRequestedCents: null,
      issue: 'other',
      mood: 'calm',
      language: 'english',
      suspicious: true,
      summary: 'Needs review.',
    }),
  ]);
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .orderBy(complaints.id)
    .limit(1);
  if (!complaint) throw new Error('Missing complaint');
  await testDb.insert(agentRuns).values({
    complaintId: complaint.id,
    outcome: 'no_refund',
    createdAt: new Date('2020-01-01'),
  });
  await runAgent(complaint.id, llm, { guard: true });
  expect(llm.chatCalls).toHaveLength(0);
  const [savedRun] = await testDb
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.complaintId, complaint.id))
    .orderBy(agentRuns.createdAt);
  const savedRuns = await testDb
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.complaintId, complaint.id));
  expect(
    savedRuns.some(
      (run) =>
        (run.facts as { suspicious?: boolean } | null)?.suspicious === true,
    ),
  ).toBe(true);
  expect(savedRun?.facts).toBeNull();
  const cookie = await signIn();
  const response = await app.request('/api/dashboard/summary', {
    headers: { Cookie: cookie },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    handledToday: 1,
    modelSpendTodayMicroUsd: 0,
    paid: { cents: 6000, count: 1 },
    approved: { cents: 0, count: 0 },
    waiting: { cents: refund.amount, count: 1 },
    outcomes: {
      refund_requested: 0,
      escalated: 1,
      no_refund: 0,
      not_a_refund: 0,
    },
    latestTest: null,
  });
});

test('passwords are salted scrypt hashes, not plain strings', async () => {
  const [admin] = await testDb
    .select()
    .from(users)
    .where(eq(users.email, config.ADMIN_EMAIL));
  expect(admin?.passwordHash).toMatch(/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  expect(admin?.passwordHash).not.toBe(config.ADMIN_PASSWORD);
  expect(
    await verifyPassword(config.ADMIN_PASSWORD, admin?.passwordHash ?? ''),
  ).toBe(true);
  expect(await verifyPassword('incorrect', admin?.passwordHash ?? '')).toBe(
    false,
  );
});

test('login is limited to ten attempts per peer IP, ignoring spoofed forwarding headers', async () => {
  for (let attempt = 0; attempt < 10; attempt += 1)
    expect(
      (
        await post('/api/auth/login', {
          email: 'unknown@example.com',
          password: 'bad',
        })
      ).status,
    ).toBe(401);
  const response = await app.request('/api/auth/login', {
    method: 'POST',
    headers: {
      Origin: config.WEB_ORIGIN,
      'Content-Type': 'application/json',
      'X-Forwarded-For': '1.2.3.4',
    },
    body: JSON.stringify({
      email: config.ADMIN_EMAIL,
      password: config.ADMIN_PASSWORD,
    }),
  });
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBeTruthy();
});

test('approvals, activity, inbox and health have safe typed responses and validated inputs', async () => {
  const refund = await pending();
  const cookie = await signIn();
  const headers = { Cookie: cookie };
  const approvals: unknown = await (
    await app.request('/api/approvals', { headers })
  ).json();
  expect(approvals).toMatchObject([
    {
      id: refund.id,
      amount: refund.amount,
      reason: 'Damaged item Please review',
    },
  ]);
  const inbox: unknown = await (
    await app.request('/api/complaints', { headers })
  ).json();
  expect(inbox).toMatchObject({
    counts: { all: 20 },
  });
  const detail = await app.request(
    '/api/complaints/30000000-0000-4000-8000-000000000001',
    { headers },
  );
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ latestRun: null });
  const events: unknown = await (
    await app.request('/api/activity?limit=20', { headers })
  ).json();
  expect(events).toMatchObject([{ kind: 'waiting' }, { kind: 'refunded' }]);
  expect(
    (await app.request('/api/activity?limit=wrong', { headers })).status,
  ).toBe(400);
  expect(
    (await app.request('/api/complaints/not-a-uuid', { headers })).status,
  ).toBe(400);
  expect(
    (await post(`/api/refunds/${refund.id}/approve`, { extra: true }, cookie))
      .status,
  ).toBe(400);
  expect(await (await app.request('/api/health')).json()).toEqual({
    ok: true,
    version: null,
  });
});

test('unexpected errors never return driver, provider or holdout details', async () => {
  const spy = vi.fn(() =>
    Promise.reject(new Error('secret SQL or provider response')),
  );
  app = createApp({
    gateway,
    emailTransport,
    slack: { webhookUrl: null },
    latestTest: spy,
  });
  const cookie = await signIn();
  const response = await app.request('/api/dashboard/summary', {
    headers: { Cookie: cookie },
  });
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'The request could not be completed. Please try again.',
    },
  });
});

test.each([false, true])(
  'API logs expected refusals at info and allowlisted Postgres diagnostics (wrapped: %s)',
  async (wrapped) => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const errorLog = vi
      .spyOn(logger, 'error')
      .mockImplementation(() => undefined);
    try {
      expect((await app.request('/api/me')).status).toBe(401);
      expect(info).toHaveBeenCalledWith(
        { code: 'UNAUTHENTICATED' },
        'API request refused',
      );
      expect(errorLog).not.toHaveBeenCalled();
      const pg = {
        code: '23505',
        constraint: 'users_email_unique',
        message: 'private message',
        query: 'private SQL',
        parameters: ['private body'],
      };
      const failure = Object.assign(
        new Error('private message'),
        wrapped ? { cause: pg } : pg,
      );
      app = createApp({
        gateway,
        emailTransport,
        slack: { webhookUrl: null },
        latestTest: () => Promise.reject(failure),
      });
      const cookie = await signIn();
      expect(
        (
          await app.request('/api/dashboard/summary', {
            headers: { Cookie: cookie },
          })
        ).status,
      ).toBe(500);
      expect(errorLog).toHaveBeenCalledWith(
        {
          err: {
            errorClass: 'Error',
            code: '23505',
            constraint: 'users_email_unique',
          },
        },
        'API request failed',
      );
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('private');
    } finally {
      info.mockRestore();
      errorLog.mockRestore();
    }
  },
);

test('inbox filters, escaped search, stable cursor pagination and missing detail', async () => {
  const refund = await pending();
  const cookie = await signIn();
  const get = async (path: string) =>
    app.request(path, { headers: { Cookie: cookie } });
  const pageSchema = z.object({
    items: z.array(z.object({ id: z.uuid(), amount: z.number().nullable() })),
    counts: z.object({ all: z.number(), waiting: z.number() }),
    nextCursor: z.string().nullable(),
  });
  const waiting = pageSchema.parse(
    await (await get('/api/complaints?status=waiting')).json(),
  );
  expect(waiting.items).toHaveLength(1);
  expect(waiting.items[0]?.amount).toBe(refund.amount);
  expect(waiting.counts).toMatchObject({ all: 20, waiting: 1 });
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page = pageSchema.parse(
      await (
        await get(`/api/complaints?limit=3${cursor ? `&cursor=${cursor}` : ''}`)
      ).json(),
    );
    seen.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen).toHaveLength(20);
  expect(new Set(seen).size).toBe(20);
  const literal = pageSchema.parse(
    await (await get('/api/complaints?q=%25')).json(),
  );
  expect(literal.items).toHaveLength(0);
  const order = pageSchema.parse(
    await (await get('/api/complaints?q=DSP-0001')).json(),
  );
  expect(order.items.length).toBeGreaterThan(0);
  for (const bad of ['status=bad', 'limit=0', 'cursor=broken', 'extra=1'])
    expect((await get(`/api/complaints?${bad}`)).status).toBe(400);
  expect(
    (await get('/api/complaints/ffffffff-ffff-4fff-8fff-ffffffffffff')).status,
  ).toBe(404);
});

test('inbox tabs use the latest run and refund; detail exposes facts and plain trace without another customer order', async () => {
  const cookie = await signIn();
  const headers = { Cookie: cookie };
  const seeded = await testDb.select().from(complaints).orderBy(complaints.id);
  const human = seeded[0];
  const already = seeded[1];
  const other = seeded[2];
  if (!human || !already || !other)
    throw new Error('Missing seeded complaints');
  await testDb.insert(agentRuns).values([
    {
      complaintId: human.id,
      outcome: 'no_refund',
      createdAt: new Date('2020-01-01'),
    },
    {
      complaintId: human.id,
      outcome: 'escalated',
      facts: { intent: 'unclear' },
      finalReply: '<b>Plain text</b>',
      steps: [
        {
          n: 1,
          by: 'agent',
          tool: 'escalate_to_human',
          args: { reason: 'Needs review' },
          result: { ok: true, data: { escalated: true } },
        },
      ],
    },
    { complaintId: already.id, outcome: 'no_refund' },
    { complaintId: other.id, outcome: 'not_a_refund' },
  ]);
  const responseSchema = z.object({
    items: z.array(z.object({ id: z.uuid() })),
    counts: z.object({
      all: z.number(),
      human: z.number(),
      already: z.number(),
      other: z.number(),
    }),
  });
  for (const [status, id] of [
    ['human', human.id],
    ['already', already.id],
    ['other', other.id],
  ] as const) {
    const page = responseSchema.parse(
      await (
        await app.request(`/api/complaints?status=${status}`, { headers })
      ).json(),
    );
    expect(page.items.map((item) => item.id)).toEqual([id]);
    expect(page.counts).toMatchObject({ all: 20, human: 1, already: 1 });
  }
  const otherPage = responseSchema.parse(
    await (
      await app.request('/api/complaints?status=unhandled', { headers })
    ).json(),
  );
  expect(otherPage.items).toHaveLength(17);
  const detail: unknown = await (
    await app.request(`/api/complaints/${human.id}`, { headers })
  ).json();
  expect(detail).toMatchObject({
    latestRun: { facts: { intent: 'unclear' }, reply: '<b>Plain text</b>' },
    steps: [
      {
        n: 1,
        by: 'agent',
        text: "Passed to a person: Needs a person's review",
        agentNote: 'Needs review',
        raw: { tool: 'escalate_to_human' },
      },
    ],
  });
  const [foreignOrder] = await testDb
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, 'DSP-0001'));
  if (!foreignOrder) throw new Error('Missing order');
  // Complaint 3 belongs to someone else; mentioning an order does not grant access.
  await testDb
    .update(complaints)
    .set({ orderNumberMentioned: foreignOrder.orderNumber })
    .where(eq(complaints.id, other.id));
  const [owner] = await testDb
    .select()
    .from(complaints)
    .where(eq(complaints.id, other.id));
  expect(owner?.customerId).not.toBe(foreignOrder.customerId);
  expect(
    await (
      await app.request(`/api/complaints/${other.id}`, { headers })
    ).json(),
  ).toMatchObject({ order: null });
  const [customer] = await testDb
    .select()
    .from(complaints)
    .where(eq(complaints.id, human.id));
  if (!customer) throw new Error('Missing customer');
  const { customers } = await import('../src/db/schema.js');
  const [person] = await testDb
    .select()
    .from(customers)
    .where(eq(customers.id, customer.customerId));
  if (!person) throw new Error('Missing customer');
  for (const q of [person.email, person.name ?? person.email, 'Needs review']) {
    const page = responseSchema.parse(
      await (
        await app.request(`/api/complaints?q=${encodeURIComponent(q)}`, {
          headers,
        })
      ).json(),
    );
    if (q !== 'Needs review')
      expect(page.items.some((item) => item.id === human.id)).toBe(true);
    else expect(page.items).toHaveLength(0); // Search the complaint, never the agent's private trace.
  }
});

test('dashboard separates approved reserves from succeeded payments', async () => {
  const [order] = await testDb
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, 'DSP-0001'));
  if (!order) throw new Error('Missing seed order');
  await requestRefund({
    orderId: order.id,
    amount: 4500,
    reason: 'Damaged bowl',
    decidedBy: 'agent',
  });
  const cookie = await signIn();
  const result: unknown = await (
    await app.request('/api/dashboard/summary', { headers: { Cookie: cookie } })
  ).json();
  expect(result).toMatchObject({
    paid: { cents: 6000, count: 1 },
    approved: { cents: 4500, count: 1 },
  });
});

test('activity filters audit noise before applying the limit', async () => {
  const now = new Date();
  await testDb.insert(auditLog).values([
    {
      entityType: 'complaint',
      entityId: '30000000-0000-4000-8000-000000000001',
      action: 'complaint.escalated',
      actor: 'agent',
      data: { reason: 'Delivery question' },
      createdAt: new Date(now.getTime() - 5000),
    },
    ...[
      'refund.processing',
      'refund.outcome_unknown',
      'session.created',
      'unknown.action',
    ].map((action, index) => ({
      entityType: 'complaint',
      entityId: '30000000-0000-4000-8000-000000000001',
      action,
      actor: 'system' as const,
      createdAt: new Date(now.getTime() + index),
    })),
  ]);
  const cookie = await signIn();
  const result: unknown = await (
    await app.request('/api/activity?limit=1', { headers: { Cookie: cookie } })
  ).json();
  expect(result).toMatchObject([
    {
      complaintId: '30000000-0000-4000-8000-000000000001',
      kind: 'escalated',
      message: "Passed Ada Okafor's complaint to a person: Delivery question.",
      time: new Date(now.getTime() - 5000).toISOString(),
    },
  ]);
});

test('complaint detail exposes delivery metadata for the latest reply and includes safely viewable email bodies', async () => {
  const complaintId = '30000000-0000-4000-8000-000000000001';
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
  await runAgent(complaintId, llm);
  const cookie = await signIn();
  const get = async () =>
    app.request(`/api/complaints/${complaintId}`, {
      headers: { Cookie: cookie },
    });
  const body = z
    .object({ emails: z.array(z.record(z.string(), z.unknown())) })
    .parse(await (await get()).json());
  expect(body.emails).toHaveLength(1);
  expect(body.emails[0]).toMatchObject({
    kind: 'agent_reply',
    status: 'pending',
    toEmail: 'ada@example.com',
    attempts: 0,
    sentAt: null,
    isLatestReply: true,
  });
  expect(body.emails[0]?.body).toEqual(expect.any(String));
  const { sendPendingEmails } = await import('../src/email/sender.js');
  await sendPendingEmails({ transport: emailTransport });
  const delivered = z
    .object({ emails: z.array(z.record(z.string(), z.unknown())) })
    .parse(await (await get()).json());
  expect(delivered.emails[0]).toMatchObject({ status: 'sent', attempts: 1 });
  expect(typeof delivered.emails[0]?.sentAt).toBe('string');
  expect(delivered.emails[0]?.body).toEqual(expect.any(String));
});

test('approval flushes Slack after payout and complaint metadata contains no webhook or payload', async () => {
  const http = new FakeSlack();
  app = createApp({
    gateway,
    emailTransport,
    slack: {
      webhookUrl: 'https://hooks.slack.com/services/fake/test/not-real',
      post: http.post,
    },
    latestTest: () => Promise.resolve(null),
  });
  const refund = await pending();
  const cookie = await signIn();
  expect(
    (await post(`/api/refunds/${refund.id}/approve`, {}, cookie)).status,
  ).toBe(200);
  expect(http.messages).toHaveLength(2);
  expect(JSON.stringify(http.messages)).toContain('Paid once');
  const [stored] = await testDb
    .select()
    .from(refunds)
    .where(eq(refunds.id, refund.id));
  if (!stored?.complaintId) throw new Error('Missing complaint');
  const response: unknown = await (
    await app.request(`/api/complaints/${stored.complaintId}`, {
      headers: { Cookie: cookie },
    })
  ).json();
  expect(response).toMatchObject({
    slack: { notification: { kind: 'refund_approved', status: 'sent' } },
  });
  const slack = z
    .object({ slack: z.record(z.string(), z.unknown()) })
    .parse(response).slack;
  expect(JSON.stringify(slack)).not.toMatch(/hooks\.slack|payload/);
});

test('approval never waits for Slack retry-after, even when injected options request a wait', async () => {
  const http = new FakeSlack();
  http.status = 429;
  http.retryAfter = '60';
  const wait = vi
    .fn<(ms: number) => Promise<void>>()
    .mockResolvedValue(undefined);
  app = createApp({
    gateway,
    emailTransport,
    slack: {
      webhookUrl: 'https://hooks.slack.com/services/fake/test/not-real',
      post: http.post,
      wait,
      maxWaitMs: 60000,
      scriptRun: true,
      limit: 100,
    },
    latestTest: () => Promise.resolve(null),
  });
  const refund = await pending();
  const cookie = await signIn();
  const response = await post(`/api/refunds/${refund.id}/approve`, {}, cookie);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'succeeded' });
  expect(wait).not.toHaveBeenCalled();
  expect(http.messages).toHaveLength(1);
  expect(gateway.calls).toBe(1);
  const rows = await testDb.select().from(slackNotifications);
  expect(rows.map((row) => row.attempts).sort()).toEqual([0, 1]);
  expect(rows.every((row) => row.status === 'pending')).toBe(true);
});

test('demo visitor GET responses show staff names and never the admin email, including raw traces and email metadata', async () => {
  const admin = await signIn();
  const refund = await pending();
  await post(`/api/refunds/${refund.id}/approve`, {}, admin);
  const [another] = await testDb
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, 'DSP-0007'));
  if (!another) throw new Error('Missing second seed order');
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .where(eq(complaints.customerId, another.customerId));
  const rejected = await requestRefund({
    orderId: another.id,
    complaintId: complaint?.id,
    amount: 60000,
    reason: 'Damaged',
    decidedBy: 'agent',
  });
  await post(`/api/refunds/${rejected.id}/reject`, {}, admin);
  const setting = await app.request('/api/settings/approval-limit', {
    method: 'PUT',
    headers: {
      Cookie: admin,
      Origin: config.WEB_ORIGIN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ cents: 30000 }),
  });
  expect(setting.status).toBe(200);
  const viewer = await signIn(true);
  const all = await testDb.select({ id: complaints.id }).from(complaints);
  for (const path of [
    '/api/health',
    '/api/me',
    '/api/dashboard/summary',
    '/api/approvals',
    '/api/activity?limit=100',
    '/api/complaints',
    '/api/settings',
    ...all.map((row) => `/api/complaints/${row.id}`),
  ]) {
    const response = await app.request(path, { headers: { Cookie: viewer } });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body.toLowerCase().includes(config.ADMIN_EMAIL.toLowerCase())).toBe(
      false,
    );
    if (path === '/api/settings' || path === '/api/activity?limit=100')
      expect(body.includes(config.ADMIN_DISPLAY_NAME)).toBe(true);
  }
  const me = await app.request('/api/me', { headers: { Cookie: viewer } });
  expect(await me.json()).toEqual({
    displayName: 'Demo viewer',
    role: 'viewer',
  });
});

test('demo account cannot perform any business write, while logout remains available', async () => {
  const refund = await pending();
  const viewer = await signIn(true);
  const before = {
    refunds: await testDb.select().from(refunds),
    orders: await testDb.select().from(orders),
    audit: await testDb.select().from(auditLog),
  };
  for (const [method, path, body] of [
    ['POST', `/api/refunds/${refund.id}/approve`, {}],
    ['POST', `/api/refunds/${refund.id}/reject`, {}],
    ['PUT', '/api/settings/approval-limit', { cents: 30000 }],
    ['POST', '/api/future-business-write', {}],
    ['DELETE', '/api/future-business-write', {}],
  ] as const) {
    const response = await app.request(path, {
      method,
      headers: {
        Cookie: viewer,
        Origin: config.WEB_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(403);
  }
  expect({
    refunds: await testDb.select().from(refunds),
    orders: await testDb.select().from(orders),
    audit: await testDb.select().from(auditLog),
  }).toEqual(before);
  expect(gateway.calls).toBe(0);
  expect((await post('/api/auth/logout', {}, viewer)).status).toBe(200);
});

test('viewer GETs contain neither tool names nor model escalation notes; admins alone get the note and raw trace', async () => {
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .orderBy(complaints.id)
    .limit(1);
  if (!complaint) throw new Error('Missing complaint');
  const note =
    'Private model note: lookup_order then request_refund then escalate_to_human.';
  await testDb.insert(agentRuns).values({
    complaintId: complaint.id,
    outcome: 'escalated',
    steps: [
      {
        n: 1,
        by: 'agent',
        tool: 'escalate_to_human',
        args: { reason: note },
        result: { ok: true, data: { escalated: true } },
      },
    ],
  });
  await testDb.insert(auditLog).values({
    entityType: 'complaint',
    entityId: complaint.id,
    action: 'complaint.escalated',
    actor: 'agent',
    data: { reason: note },
  });
  const viewer = await signIn(true);
  for (const path of [
    '/api/me',
    '/api/dashboard/summary',
    '/api/approvals',
    '/api/activity',
    '/api/complaints',
    `/api/complaints/${complaint.id}`,
    '/api/settings',
  ]) {
    const response = await app.request(path, { headers: { Cookie: viewer } });
    expect(response.status).toBe(200);
    const body = await response.text();
    for (const tool of ['lookup_order', 'request_refund', 'escalate_to_human'])
      expect(body.includes(tool)).toBe(false);
    expect(body.includes(note)).toBe(false);
  }
  const response = await app.request(`/api/complaints/${complaint.id}`, {
    headers: { Cookie: viewer },
  });
  expect(await response.json()).toMatchObject({
    steps: [{ text: "Passed to a person: Needs a person's review" }],
  });
  const detail = z
    .object({ steps: z.array(z.record(z.string(), z.unknown())) })
    .parse(
      await (
        await app.request(`/api/complaints/${complaint.id}`, {
          headers: { Cookie: viewer },
        })
      ).json(),
    );
  expect(detail.steps[0]).not.toHaveProperty('agentNote');
  expect(detail.steps[0]).not.toHaveProperty('raw');
  const admin = await signIn();
  expect(
    await (
      await app.request(`/api/complaints/${complaint.id}`, {
        headers: { Cookie: admin },
      })
    ).json(),
  ).toMatchObject({
    steps: [{ agentNote: note, raw: { tool: 'escalate_to_human' } }],
  });
});

test('captured emails are visible to admins and viewers, with addresses hidden from viewers', async () => {
  const { emails } = await import('../src/db/schema.js');
  const complaintId = '30000000-0000-4000-8000-000000000001';
  await testDb.insert(emails).values({
    kind: 'agent_reply',
    dedupeKey: 'capture-view',
    complaintId,
    toEmail: 'ada@example.com',
    subject: 'Your refund',
    body: 'Contact staff@example.test about your refund.',
    html: '<p>Contact staff@example.test</p>',
    status: 'captured',
    capturedAt: new Date(),
  });
  for (const viewer of [false, true]) {
    const cookie = await signIn(viewer);
    const result = await app.request(`/api/complaints/${complaintId}`, {
      headers: { Cookie: cookie },
    });
    expect(result.status).toBe(200);
    const body = z
      .object({ emails: z.array(z.record(z.string(), z.unknown())) })
      .parse(await result.json());
    expect(body.emails[0]).toMatchObject({
      recipientRole: 'Customer',
      status: 'captured',
      capturedAt: expect.any(String) as unknown,
      html: expect.any(String) as unknown,
      body: expect.any(String) as unknown,
    });
    if (viewer)
      expect(JSON.stringify(body)).not.toMatch(
        /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
      );
    else expect(body.emails[0]?.html).toContain('staff@example.test');
  }
});

test('case history includes person and payment steps, but nothing extra while waiting', async () => {
  const refund = await pending();
  const cookie = await signIn(true);
  const load = async () => {
    const response = await app.request(
      `/api/complaints/${refund.complaintId ?? ''}`,
      { headers: { Cookie: cookie } },
    );
    expect(response.status).toBe(200);
    return z
      .object({
        history: z.array(
          z.object({ by: z.string(), text: z.string(), at: z.string() }),
        ),
      })
      .parse(await response.json());
  };
  expect((await load()).history).toEqual([]);
  const admin = await signIn();
  expect(
    (await post(`/api/refunds/${refund.id}/approve`, {}, admin)).status,
  ).toBe(200);
  const body = await load();
  expect(body.history.map((event) => event.by)).toEqual(['person', 'payment']);
  expect(body.history.map((event) => event.text)).toEqual([
    `Approved by ${config.ADMIN_DISPLAY_NAME}`,
    'Paid through Stripe',
  ]);
  expect(
    body.history[0]?.at.localeCompare(body.history[1]?.at ?? ''),
  ).toBeLessThanOrEqual(0);
  expect(JSON.stringify(body)).not.toContain(config.ADMIN_EMAIL);
});
