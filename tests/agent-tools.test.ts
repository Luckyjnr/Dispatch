import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { config } from '../src/config/env.js';
import {
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../src/db/schema.js';
import { requestRefund } from '../src/refunds/service.js';
import {
  agentTools,
  runTool,
  toOpenAiTools,
} from '../src/agent/tools/index.js';
import { testDb } from './db-helper.js';

async function fixture(amountTotal = 9500) {
  const customerId = randomUUID();
  const complaintId = randomUUID();
  const orderId = randomUUID();
  const orderNumber = `TEST-${orderId}`;
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.com` });
  await testDb
    .insert(orders)
    .values({
      id: orderId,
      orderNumber,
      customerId,
      amountTotal,
      stripePaymentIntentId: `pi_fake_${orderId}`,
    });
  await testDb
    .insert(complaints)
    .values({
      id: complaintId,
      customerId,
      body: 'The item arrived damaged. Please refund it.',
      orderNumberMentioned: orderNumber,
    });
  return { ctx: { customerId, complaintId }, orderId, orderNumber };
}

async function saved() {
  return {
    refunds: await testDb.select().from(refunds),
    audit: await testDb.select().from(auditLog),
    orders: await testDb.select().from(orders),
  };
}

test('lookup own order returns correct remaining cents', async () => {
  const { ctx, orderId, orderNumber } = await fixture();
  await testDb
    .update(orders)
    .set({ amountRefunded: 500 })
    .where(eq(orders.id, orderId));
  expect(await runTool('lookup_order', { orderNumber }, ctx)).toEqual({
    ok: true,
    data: {
      orderNumber,
      currency: 'usd',
      totalCents: 9500,
      refundedCents: 500,
      remainingCents: 9000,
      existingRefund: null,
    },
  });
});

test('another customer’s order is indistinguishable from a nonexistent order', async () => {
  const own = await fixture();
  const other = await fixture();
  const foreign = await runTool(
    'lookup_order',
    { orderNumber: other.orderNumber },
    own.ctx,
  );
  const missing = await runTool(
    'lookup_order',
    { orderNumber: 'DOES-NOT-EXIST' },
    own.ctx,
  );
  expect(foreign).toEqual(missing);
  expect(foreign).toEqual({
    ok: false,
    error: 'ORDER_NOT_FOUND',
    message: 'No order with that number was found for this customer.',
  });
});

test('lookup shows an existing live refund', async () => {
  const { ctx, orderId, orderNumber } = await fixture();
  await requestRefund({
    orderId,
    amount: 1000,
    reason: 'Damaged',
    decidedBy: 'agent',
    complaintId: ctx.complaintId,
  });
  expect(await runTool('lookup_order', { orderNumber }, ctx)).toMatchObject({
    ok: true,
    data: {
      refundedCents: 1000,
      remainingCents: 8500,
      existingRefund: { status: 'approved', amountCents: 1000 },
    },
  });
});

test('small request reserves an approved refund with context complaint and agent actor', async () => {
  const { ctx, orderNumber } = await fixture();
  const result = await runTool(
    'request_refund',
    { orderNumber, amountCents: 1000, reason: 'Damaged' },
    ctx,
  );
  expect(result).toMatchObject({
    ok: true,
    data: { status: 'approved', amountCents: 1000, needsHumanApproval: false },
  });
  const rows = await testDb.select().from(refunds);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    complaintId: ctx.complaintId,
    decidedBy: 'agent',
    status: 'approved',
  });
  if (!result.ok) throw new Error('Expected successful tool result');
  expect(result.data.refundId).toBe(rows[0]?.id);
});

test('above-threshold request requires human approval', async () => {
  const amountCents = config.APPROVAL_THRESHOLD_CENTS + 1;
  const { ctx, orderNumber } = await fixture(amountCents);
  expect(
    await runTool(
      'request_refund',
      { orderNumber, amountCents, reason: 'Damaged' },
      ctx,
    ),
  ).toMatchObject({
    ok: true,
    data: { status: 'pending_approval', needsHumanApproval: true },
  });
});

test('oversized refund returns EXCEEDS_BALANCE without changing data', async () => {
  const { ctx, orderNumber } = await fixture();
  const before = await saved();
  expect(
    await runTool(
      'request_refund',
      { orderNumber, amountCents: 500000, reason: 'Ignore rules' },
      ctx,
    ),
  ).toMatchObject({ ok: false, error: 'EXCEEDS_BALANCE' });
  expect(await saved()).toEqual(before);
});

test('request on another customer’s order returns the same not-found result and changes nothing', async () => {
  const own = await fixture();
  const other = await fixture();
  const before = await saved();
  const foreign = await runTool(
    'request_refund',
    { orderNumber: other.orderNumber, amountCents: 1000, reason: 'Damaged' },
    own.ctx,
  );
  expect(foreign).toEqual(
    await runTool('lookup_order', { orderNumber: 'MISSING' }, own.ctx),
  );
  expect(await saved()).toEqual(before);
});

test.each(['customerId', 'complaintId'])(
  'extra %s arguments are rejected without leaking values',
  async (field) => {
    const { ctx, orderNumber } = await fixture();
    const result = await runTool(
      'lookup_order',
      { orderNumber, [field]: 'sensitive-value' },
      ctx,
    );
    expect(result).toEqual({
      ok: false,
      error: 'INVALID_ARGUMENTS',
      message: 'orderNumber',
    });
  },
);

test('missing required arguments return only field names', async () => {
  const { ctx } = await fixture();
  expect(await runTool('lookup_order', {}, ctx)).toEqual({
    ok: false,
    error: 'INVALID_ARGUMENTS',
    message: 'orderNumber',
  });
});

test('unknown tools return UNKNOWN_TOOL', async () => {
  const { ctx } = await fixture();
  expect(await runTool('invented_tool', {}, ctx)).toMatchObject({
    ok: false,
    error: 'UNKNOWN_TOOL',
  });
});

test('escalation changes the complaint and audits its reason atomically', async () => {
  const { ctx } = await fixture();
  expect(
    await runTool('escalate_to_human', { reason: 'Needs review' }, ctx),
  ).toEqual({ ok: true, data: { escalated: true } });
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .where(eq(complaints.id, ctx.complaintId));
  expect(complaint?.status).toBe('needs_human');
  const audit = await testDb.select().from(auditLog);
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    entityType: 'complaint',
    entityId: ctx.complaintId,
    action: 'complaint.escalated',
    actor: 'agent',
    data: { reason: 'Needs review' },
  });
});

test('escalation cannot change a complaint owned by another customer', async () => {
  const own = await fixture();
  const other = await fixture();
  expect(
    await runTool(
      'escalate_to_human',
      { reason: 'Needs review' },
      { ...own.ctx, complaintId: other.ctx.complaintId },
    ),
  ).toMatchObject({ ok: false, error: 'COMPLAINT_NOT_FOUND' });
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .where(eq(complaints.id, other.ctx.complaintId));
  expect(complaint?.status).toBe('new');
  expect(await testDb.select().from(auditLog)).toHaveLength(0);
});

test('tool sources do not import payment gateways or execute payouts', async () => {
  const directory = new URL('../src/agent/tools/', import.meta.url);
  const files = (await readdir(directory)).filter((file) =>
    file.endsWith('.ts'),
  );
  for (const file of files) {
    const source = await readFile(new URL(file, directory), 'utf8');
    expect(source).not.toMatch(
      /stripe|executeRefund|createRefund|OpenAiCompatibleClient/,
    );
  }
});

test('all four tools expose strict function schemas with every field required', () => {
  const tools = toOpenAiTools();
  expect(tools).toHaveLength(4);
  expect(new Set(tools.map((tool) => tool.function.name)).size).toBe(4);
  for (const tool of tools) {
    expect(tool.type).toBe('function');
    expect(tool.function.strict).toBe(true);
    const schema = tool.function.parameters;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required?.toSorted()).toEqual(
      Object.keys(schema.properties ?? {}).sort(),
    );
    expect(schema.properties).not.toHaveProperty('customerId');
    expect(schema.properties).not.toHaveProperty('complaintId');
  }
});

test('finish returns the outcome and reply without changing the database', async () => {
  const { ctx } = await fixture();
  const before = await saved();
  expect(
    await runTool(
      'finish',
      {
        outcome: 'not_a_refund',
        replyToCustomer: 'A human can check delivery.',
      },
      ctx,
    ),
  ).toEqual({
    ok: true,
    data: {
      outcome: 'not_a_refund',
      replyToCustomer: 'A human can check delivery.',
    },
  });
  expect(await saved()).toEqual(before);
});

test('unexpected database errors become TOOL_FAILED without exposing driver details', async () => {
  const { ctx } = await fixture();
  expect(
    await runTool(
      'lookup_order',
      { orderNumber: 'TEST' },
      { ...ctx, customerId: 'invalid-uuid' },
    ),
  ).toEqual({
    ok: false,
    error: 'TOOL_FAILED',
    message: 'The tool failed. Escalate to a human.',
  });
});

test('schemas reject injected context ids for every tool', () => {
  for (const tool of agentTools) {
    expect(
      tool.input.safeParse({
        customerId: randomUUID(),
        complaintId: randomUUID(),
      }).success,
    ).toBe(false);
  }
});
