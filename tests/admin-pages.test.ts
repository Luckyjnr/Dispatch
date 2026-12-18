import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import {
  refundListSchema,
  runListSchema,
  runDetailSchema,
  evaluationResultsSchema,
} from '../shared/admin-pages.js';
import { createApp } from '../src/api/app.js';
import { seedDatabase } from '../src/db/seed.js';
import { config } from '../src/config/env.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  llmCalls,
  refunds,
  sessions,
  users,
} from '../src/db/schema.js';
import { testDb } from './db-helper.js';

const app = createApp({ latestTest: () => Promise.resolve(null) });
let admin = '';
let viewer = '';
const orderId = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const complaintId = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const runIds = [randomUUID(), randomUUID(), randomUUID()];
beforeEach(async () => {
  await seedDatabase();
  const staff = await testDb.select().from(users);
  for (const user of staff) {
    const token = randomBytes(32).toString('hex');
    await testDb.insert(sessions).values({
      userId: user.id,
      tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 3600000),
    });
    if (user.role === 'admin') admin = `dispatch_session=${token}`;
    else viewer = `dispatch_session=${token}`;
  }
  await testDb.delete(refunds);
  for (const [index, status] of (
    ['succeeded', 'pending_approval', 'failed'] as const
  ).entries()) {
    await testDb
      .update(complaints)
      .set({
        orderNumberMentioned: `DSP-${String(index + 1).padStart(4, '0')}`,
      })
      .where(eq(complaints.id, complaintId(index + 1)));
    const [refund] = await testDb
      .insert(refunds)
      .values({
        orderId: orderId(index + 1),
        complaintId: complaintId(index + 1),
        amount: 1000 + index * 100,
        currency: index === 2 ? 'eur' : 'usd',
        reason: 'Damaged',
        status,
        decidedBy: 'agent',
        approvedBy: index === 0 ? config.ADMIN_EMAIL : null,
        idempotencyKey: `admin-pages-${String(index)}`,
        createdAt: new Date(
          `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
        ),
      })
      .returning();
    if (status === 'succeeded' && refund)
      await testDb.insert(auditLog).values({
        entityType: 'refund',
        entityId: refund.id,
        action: 'refund.succeeded',
        actor: 'system',
        createdAt: new Date(),
        data: {},
      });
    await testDb.insert(agentRuns).values({
      id: runIds[index],
      complaintId: complaintId(index + 1),
      outcome: index === 2 ? 'escalated' : 'refund_requested',
      model: 'fixture-model',
      inputTokens: 100,
      outputTokens: 10,
      costMicroUsd: 12,
      latencyMs: 1000 + index,
      facts: { suspicious: index === 2 },
      finalReply: 'Contact customer-private@example.test',
      createdAt: new Date(
        `2026-12-${String(index + 1).padStart(2, '0')}T11:00:00Z`,
      ),
      steps: [
        {
          n: 1,
          by: index === 2 ? 'code' : 'agent',
          ...(index === 2 ? { kind: 'guardrail' } : {}),
          tool: index === 2 ? 'escalate_to_human' : 'lookup_order',
          args:
            index === 2
              ? { reason: 'Suspicious message (possible prompt injection)' }
              : {
                  orderNumber: 'DSP-0001',
                  private: 'customer-private@example.test',
                },
          result: {
            ok: true,
            data:
              index === 2
                ? { escalated: true }
                : {
                    orderNumber: 'DSP-0001',
                    totalCents: 4500,
                    refundedCents: 0,
                  },
          },
        },
      ],
    });
  }
});
async function get(path: string, cookie = viewer) {
  return app.request(path, { headers: { Cookie: cookie } });
}
test('refund data loads for both roles with first names, currency, approver name and recorded paid time', async () => {
  for (const cookie of [viewer, admin]) {
    const response = await get('/api/refunds', cookie);
    expect(response.status).toBe(200);
    const data = refundListSchema.parse(await response.json());
    expect(data.total).toBe(3);
    expect(data.items.find((r) => r.status === 'succeeded')).toMatchObject({
      customerName: 'Ada',
      currency: 'usd',
      amountCents: 1000,
      approvedBy: config.ADMIN_DISPLAY_NAME,
    });
    expect(
      data.items.find((r) => r.status === 'succeeded')?.paidAt,
    ).not.toBeNull();
    expect(data.summary.paidThisMonth).toEqual([
      { currency: 'usd', cents: 1000, count: 1 },
    ]);
    expect(data.summary.waiting).toEqual([
      { currency: 'usd', cents: 1100, count: 1 },
    ]);
    expect(data.summary.failed).toBe(1);
  }
});
test('refund status, UTC date range, order search, escaped wildcards and pagination', async () => {
  const data = async (path: string) =>
    refundListSchema.parse(await (await get(path)).json());
  expect(
    (await data('/api/refunds?status=pending_approval')).items.map(
      (r) => r.status,
    ),
  ).toEqual(['pending_approval']);
  expect(
    (await data('/api/refunds?from=2026-12-02&to=2026-12-02')).items.map(
      (r) => r.orderNumber,
    ),
  ).toEqual(['DSP-0002']);
  expect((await data('/api/refunds?q=DSP-0003')).total).toBe(1);
  expect((await data('/api/refunds?q=%25')).total).toBe(0);
  const first = await data('/api/refunds?limit=1');
  const second = await data('/api/refunds?limit=1&page=2');
  expect(first.pages).toBe(3);
  expect(first.items[0]?.id).not.toBe(second.items[0]?.id);
  expect((await data('/api/refunds?q=missing')).items).toEqual([]);
});
test.each([
  '/api/refunds?status=bad',
  '/api/refunds?from=wrong',
  '/api/refunds?from=2026-12-03&to=2026-12-01',
  '/api/refunds?page=0',
  '/api/refunds?limit=1000',
  '/api/agent-runs?flagged=bad',
  '/api/agent-runs?outcome=bad',
  '/api/agent-runs?limit=1&limit=2',
  '/api/tests?unknown=1',
])('invalid filters return a safe 400: %s', async (path) => {
  expect((await get(path)).status).toBe(400);
});
test('agent runs load ledger budget, safety flags, outcome and date filters, and distinct pages', async () => {
  await testDb.insert(llmCalls).values({
    provider: 'anthropic',
    model: 'fixture-model',
    inputTokens: 100,
    outputTokens: 10,
    costMicroUsd: 500,
    purpose: 'agent',
  });
  const data = async (path: string) =>
    runListSchema.parse(await (await get(path)).json());
  const all = await data('/api/agent-runs');
  expect(all.total).toBe(3);
  expect(all.budget).toEqual({
    spentMicroUsd: 500,
    limitCents: config.LLM_DAILY_BUDGET_CENTS,
    timezone: 'Africa/Lagos',
  });
  expect((await data('/api/agent-runs?flagged=yes')).items).toHaveLength(1);
  expect((await data('/api/agent-runs?flagged=yes')).items[0]).toMatchObject({
    guardrail: true,
    suspicious: true,
  });
  expect((await data('/api/agent-runs?outcome=refund_requested')).total).toBe(
    2,
  );
  expect(
    (await data('/api/agent-runs?from=2026-12-02&to=2026-12-02&q=DSP-0002'))
      .total,
  ).toBe(1);
  expect((await data('/api/agent-runs?limit=1')).items[0]?.id).not.toBe(
    (await data('/api/agent-runs?limit=1&page=2')).items[0]?.id,
  );
});
test('run detail loads the requested run rather than the latest run on that case; viewers get no raw details', async () => {
  const id = runIds[0];
  if (!id) throw new Error('Missing fixture id');
  await testDb.insert(agentRuns).values({
    complaintId: complaintId(1),
    model: 'newer-model',
    outcome: 'no_refund',
  });
  const data = runDetailSchema.parse(
    await (await get(`/api/agent-runs/${id}`)).json(),
  );
  expect(data.run.model).toBe('fixture-model');
  expect(data.steps[0]?.text).toContain('Looked up DSP-0001');
  expect(data.steps[0]).not.toHaveProperty('raw');
  expect(JSON.stringify(data)).not.toContain('@');
  const privileged = runDetailSchema.parse(
    await (await get(`/api/agent-runs/${id}`, admin)).json(),
  );
  expect(privileged.steps[0]?.raw?.tool).toBe('lookup_order');
  expect((await get(`/api/agent-runs/${randomUUID()}`)).status).toBe(404);
  expect((await get('/api/agent-runs/not-a-uuid')).status).toBe(400);
});
test('all new viewer data is address-free, even with addresses in stored names, order mentions, model and replies', async () => {
  await testDb.update(customers).set({ name: 'person@example.test' });
  await testDb
    .update(complaints)
    .set({ orderNumberMentioned: 'person@example.test' })
    .where(eq(complaints.id, complaintId(1)));
  await testDb
    .update(agentRuns)
    .set({ model: 'staff@example.test' })
    .where(eq(agentRuns.complaintId, complaintId(1)));
  for (const path of [
    '/api/refunds',
    '/api/agent-runs',
    `/api/agent-runs/${runIds[0] ?? ''}`,
    '/api/tests',
  ]) {
    const response = await get(path);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(text).not.toContain(config.ADMIN_EMAIL);
    if (path.includes('agent-runs/'))
      expect(text).not.toMatch(/lookup_order|request_refund|escalate_to_human/);
  }
});
test('tests data loads published practice/new cases; hidden set is aggregate-only or unavailable', async () => {
  const response = await get('/api/tests');
  const data = evaluationResultsSchema.parse(await response.json());
  expect(data.releaseGateEnforced).toBe(false);
  expect(data.sets.map((s) => s.key)).toEqual(['practice', 'new', 'hidden']);
  expect(data.sets[0]?.cases.length).toBeGreaterThan(0);
  expect(data.sets[1]?.cases.length).toBeGreaterThan(0);
  expect(data.sets[2]?.cases).toEqual([]);
});
test('new endpoints require sign-in and GET requests never change refunds, approvals or runs', async () => {
  const beforeRefunds = await testDb.select().from(refunds);
  const beforeRuns = await testDb.select().from(agentRuns);
  for (const path of ['/api/refunds', '/api/agent-runs', '/api/tests']) {
    expect((await get(path, '')).status).toBe(401);
    expect((await get(path)).status).toBe(200);
  }
  expect(await testDb.select().from(refunds)).toEqual(beforeRefunds);
  expect(await testDb.select().from(agentRuns)).toEqual(beforeRuns);
  const post = await app.request('/api/refunds', {
    method: 'POST',
    headers: {
      Cookie: viewer,
      Origin: config.WEB_ORIGIN,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  expect(post.status).toBe(403);
});
test('no fabricated paid date when there is no payment audit event', async () => {
  await testDb
    .delete(auditLog)
    .where(
      and(
        eq(auditLog.entityType, 'refund'),
        eq(auditLog.action, 'refund.succeeded'),
      ),
    );
  const data = refundListSchema.parse(
    await (await get('/api/refunds?status=succeeded')).json(),
  );
  expect(data.items[0]?.paidAt).toBeNull();
  expect(data.summary.paidThisMonth).toEqual([]);
});
