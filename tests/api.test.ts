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
  users,
} from '../src/db/schema.js';
import { requestRefund } from '../src/refunds/service.js';
import { runAgent } from '../src/agent/run-agent.js';
import { verifyPassword } from '../src/auth/passwords.js';
import { logger } from '../src/lib/logger.js';
import { testDb } from './db-helper.js';
import { FakeGateway } from './fakes/fake-gateway.js';
import { FakeLlm } from './fakes/fake-llm.js';

let gateway: FakeGateway;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  await seedDatabase();
  gateway = new FakeGateway();
  // Tests never inspect actual holdout files or use a real payment gateway.
  app = createApp({ gateway, latestTest: () => Promise.resolve(null) });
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
  ).toEqual({ email: config.ADMIN_EMAIL, role: 'admin' });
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
  const [stored] = await testDb
    .select()
    .from(refunds)
    .where(eq(refunds.id, refund.id));
  expect(stored?.approvedBy).toBe(config.ADMIN_EMAIL);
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
    error: { code: 'INVALID_STATUS' },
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
  const cookie = await signIn();
  const response = await app.request('/api/dashboard/summary', {
    headers: { Cookie: cookie },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    handledToday: 1,
    refunded: { cents: 6000, count: 1 },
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
  expect(inbox).toHaveLength(20);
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
  expect(await (await app.request('/api/health')).json()).toEqual({ ok: true });
});

test('unexpected errors never return driver, provider or holdout details', async () => {
  const spy = vi.fn(() =>
    Promise.reject(new Error('secret SQL or provider response')),
  );
  app = createApp({ gateway, latestTest: spy });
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
      app = createApp({ gateway, latestTest: () => Promise.reject(failure) });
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
