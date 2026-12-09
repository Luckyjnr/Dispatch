import { z } from 'zod';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { createApp } from '../src/api/app.js';
import { config } from '../src/config/env.js';
import {
  auditLog,
  customers,
  orders,
  refunds,
  sessions,
  settings,
  users,
} from '../src/db/schema.js';
import { seedDatabase } from '../src/db/seed.js';
import { requestRefund } from '../src/refunds/service.js';
import {
  changeApprovalLimit,
  ensureSettings,
  getSettings,
} from '../src/settings/service.js';
import {
  approvalLimitKey,
  approvalLimitCents,
} from '../shared/approval-limit.js';
import { testDb } from './db-helper.js';
import { FakeGateway } from './fakes/fake-gateway.js';
import { FakeMailTransport } from './fakes/fake-mail.js';

const app = createApp({
  gateway: new FakeGateway(),
  emailTransport: new FakeMailTransport(),
  slack: { webhookUrl: null },
  latestTest: () => Promise.resolve(null),
});
beforeEach(seedDatabase);
async function cookie(role: 'admin' | 'viewer') {
  const [user] = await testDb.select().from(users).where(eq(users.role, role));
  if (!user) throw new Error('Missing fixture user');
  const token = randomBytes(32).toString('hex');
  await testDb.insert(sessions).values({
    userId: user.id,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 60000),
  });
  return `dispatch_session=${token}`;
}
function put(
  cents: unknown,
  session: string,
  origin: string | null = config.WEB_ORIGIN,
) {
  return app.request('/api/settings/approval-limit', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Cookie: session,
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify({ cents }),
  });
}
async function snapshot() {
  return {
    settings: await testDb.select().from(settings),
    audit: await testDb.select().from(auditLog).orderBy(asc(auditLog.id)),
  };
}
async function order() {
  const customerId = randomUUID(),
    orderId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@fixture.test` });
  await testDb.insert(orders).values({
    id: orderId,
    customerId,
    orderNumber: `SETTING-${orderId}`,
    amountTotal: 60000,
    stripePaymentIntentId: `pi_fake_${orderId}`,
  });
  return orderId;
}

test('signed-in viewer reads the current default and history; anonymous users cannot', async () => {
  expect((await app.request('/api/settings')).status).toBe(401);
  const response = await app.request('/api/settings', {
    headers: { Cookie: await cookie('viewer') },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    approvalThresholdCents: config.APPROVAL_THRESHOLD_CENTS,
    updatedBy: 'system',
    changes: [],
  });
});
test('viewer PUT is forbidden and leaves settings and audit unchanged', async () => {
  const session = await cookie('viewer'),
    before = await snapshot();
  expect((await put(30000, session)).status).toBe(403);
  expect(await snapshot()).toEqual(before);
});
test.each([4999, 500001, 30000.5, '30000'])(
  'invalid approval limit %j changes nothing',
  async (cents) => {
    const session = await cookie('admin'),
      before = await snapshot();
    const response = await put(cents, session);
    expect(response.status).toBe(400);
    const error: unknown = await response.json();
    expect(
      z
        .object({ error: z.object({ message: z.string().min(1) }) })
        .safeParse(error).success,
    ).toBe(true);
    expect(await snapshot()).toEqual(before);
  },
);
test('admin change saves the value and exactly one audit row with old value, new value and user', async () => {
  await testDb
    .update(settings)
    .set({ value: 50000 })
    .where(eq(settings.key, approvalLimitKey));
  const response = await put(30000, await cookie('admin'));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    approvalThresholdCents: 30000,
    updatedBy: config.ADMIN_DISPLAY_NAME,
    changes: [
      { oldCents: 50000, newCents: 30000, user: config.ADMIN_DISPLAY_NAME },
    ],
  });
  const [saved] = await testDb.select().from(settings);
  expect(saved).toMatchObject({
    value: 30000,
    updatedBy: config.ADMIN_EMAIL,
  });
  expect(saved?.updatedAt).toBeInstanceOf(Date);
  const changes = await testDb
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, 'settings.approval_limit_changed'));
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({
    entityType: 'settings',
    entityId: approvalLimitKey,
    actor: 'human',
    data: { old_value: 50000, new_value: 30000, user: config.ADMIN_EMAIL },
  });
});
test('a new refund uses the new limit while an earlier refund keeps its status', async () => {
  await testDb
    .update(settings)
    .set({ value: 50000 })
    .where(eq(settings.key, approvalLimitKey));
  const earlier = await requestRefund({
    orderId: await order(),
    amount: 40000,
    decidedBy: 'agent',
    reason: 'Damaged',
  });
  expect(earlier.status).toBe('approved');
  expect((await put(30000, await cookie('admin'))).status).toBe(200);
  const next = await requestRefund({
    orderId: await order(),
    amount: 40000,
    decidedBy: 'agent',
    reason: 'Damaged',
  });
  expect(next.status).toBe('pending_approval');
  expect(
    (await testDb.select().from(refunds).where(eq(refunds.id, earlier.id)))[0]
      ?.status,
  ).toBe('approved');
  const exact = await requestRefund({
    orderId: await order(),
    amount: 30000,
    decidedBy: 'agent',
    reason: 'Damaged',
  });
  expect(exact.status).toBe('approved');
});
test.each([null, 'https://evil.example'])(
  'PUT rejects missing or wrong Origin %j without changes',
  async (origin) => {
    const session = await cookie('admin'),
      before = await snapshot();
    expect((await put(30000, session, origin)).status).toBe(403);
    expect(await snapshot()).toEqual(before);
  },
);
test('PUT requires JSON and CORS allows the PUT method for the web origin', async () => {
  const session = await cookie('admin'),
    before = await snapshot();
  const response = await app.request('/api/settings/approval-limit', {
    method: 'PUT',
    headers: {
      Origin: config.WEB_ORIGIN,
      Cookie: session,
      'Content-Type': 'text/plain',
    },
    body: '{"cents":30000}',
  });
  expect(response.status).toBe(415);
  expect(await snapshot()).toEqual(before);
  const preflight = await app.request('/api/settings/approval-limit', {
    method: 'OPTIONS',
    headers: {
      Origin: config.WEB_ORIGIN,
      'Access-Control-Request-Method': 'PUT',
    },
  });
  expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain(
    'PUT',
  );
});
test('history returns only the latest ten changes in order', async () => {
  for (let i = 0; i < 12; i += 1)
    await changeApprovalLimit(10000 + i, config.ADMIN_EMAIL);
  const result = await getSettings();
  expect(result.changes).toHaveLength(10);
  expect(result.changes.map((change) => change.newCents)).toEqual(
    Array.from({ length: 10 }, (_, i) => 10011 - i),
  );
});
test('reseeding preserves an edited setting and its history instead of reapplying the environment default', async () => {
  await changeApprovalLimit(30001, config.ADMIN_EMAIL);
  const before = await getSettings();
  await seedDatabase();
  await ensureSettings(testDb);
  expect(await getSettings()).toEqual(before);
});
test('concurrent changes serialize their old/new audit values', async () => {
  await testDb
    .update(settings)
    .set({ value: 50000 })
    .where(eq(settings.key, approvalLimitKey));
  await Promise.all([
    changeApprovalLimit(30000, 'first@admin.test'),
    changeApprovalLimit(40000, 'second@admin.test'),
  ]);
  const rows = await testDb
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, 'settings.approval_limit_changed'))
    .orderBy(asc(auditLog.id));
  expect(rows).toHaveLength(2);
  const first = rows[0]?.data as { old_value: number; new_value: number };
  const second = rows[1]?.data as { old_value: number; new_value: number };
  expect(first.old_value).toBe(50000);
  expect(second.old_value).toBe(first.new_value);
  expect((await getSettings()).approvalThresholdCents).toBe(second.new_value);
});
test.each([
  ['50', 5000],
  ['300.01', 30001],
  ['5000.00', 500000],
  ['49.99', null],
  ['5000.01', null],
  ['300.001', null],
  ['3e2', null],
  ['', null],
] as const)(
  'dollar input %s converts to integer cents safely',
  (value, cents) => {
    expect(approvalLimitCents(value)).toBe(cents);
  },
);

test.each([5000, 500000])(
  'admin can save the inclusive boundary %i cents',
  async (cents) => {
    const response = await put(cents, await cookie('admin'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      approvalThresholdCents: cents,
    });
  },
);
