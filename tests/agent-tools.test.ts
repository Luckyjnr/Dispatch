import type { ToolContext } from '../src/agent/tools/types.js';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { logger } from '../src/lib/logger.js';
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
  const orderNumber = `TEST-${orderId.toUpperCase()}`;
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.com` });
  await testDb.insert(orders).values({
    id: orderId,
    orderNumber,
    customerId,
    amountTotal,
    stripePaymentIntentId: `pi_fake_${orderId}`,
  });
  await testDb.insert(complaints).values({
    id: complaintId,
    customerId,
    body: 'The item arrived damaged. Please refund it.',
    orderNumberMentioned: orderNumber,
  });
  const ctx: ToolContext = {
    customerId,
    complaintId,
    facts: {
      orderNumber,
      intent: 'refund',
      refundScope: 'specific_amount',
      amountRequestedCents: amountTotal === 9500 ? 1000 : amountTotal,
      issue: 'damaged',
      mood: 'calm',
      language: 'english',
      suspicious: false,
      summary: 'Damaged item.',
    },
  };
  return { ctx, orderId, orderNumber };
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

test('oversized customer request escalates without a refund', async () => {
  const { ctx, orderNumber } = await fixture(1000);
  if (!ctx.facts) throw new Error('Missing fixture facts');
  ctx.facts.amountRequestedCents = 10000;
  expect(
    await runTool(
      'request_refund',
      { orderNumber, amountCents: 10000, reason: 'Damaged' },
      ctx,
    ),
  ).toMatchObject({
    ok: true,
    data: {
      escalated: true,
      reason: 'Customer asked for more than was paid (policy 3.5).',
    },
  });
  expect(await testDb.select().from(refunds)).toHaveLength(0);
});

test('model amount cannot override the requested amount', async () => {
  const { ctx, orderNumber } = await fixture(20000);
  if (!ctx.facts) throw new Error('Missing fixture facts');
  ctx.facts.amountRequestedCents = 10000;
  expect(
    await runTool(
      'request_refund',
      { orderNumber, amountCents: 1000, reason: 'Damaged' },
      ctx,
    ),
  ).toMatchObject({
    ok: true,
    data: {
      escalated: true,
      reason: 'Refund amount did not match the policy amount.',
    },
  });
  expect(await testDb.select().from(refunds)).toHaveLength(0);
});

test('full scope refunds the remaining balance exactly', async () => {
  const { ctx, orderId, orderNumber } = await fixture();
  if (!ctx.facts) throw new Error('Missing fixture facts');
  ctx.facts.refundScope = 'full';
  await testDb
    .update(orders)
    .set({ amountRefunded: 500 })
    .where(eq(orders.id, orderId));
  expect(
    await runTool(
      'request_refund',
      { orderNumber, amountCents: 9000, reason: 'Damaged' },
      ctx,
    ),
  ).toMatchObject({ ok: true, data: { amountCents: 9000 } });
});

test.each(['none', 'missing'] as const)(
  'scope %s cannot request money',
  async (scope) => {
    const { ctx, orderNumber } = await fixture();
    if (scope === 'missing') delete ctx.facts;
    else if (ctx.facts) ctx.facts.refundScope = 'none';
    expect(
      await runTool(
        'request_refund',
        { orderNumber, amountCents: 1000, reason: 'Damaged' },
        ctx,
      ),
    ).toMatchObject({ ok: true, data: { escalated: true } });
    expect(await testDb.select().from(refunds)).toHaveLength(0);
  },
);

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
      message:
        'Unexpected fields are not allowed. Expected fields: orderNumber.',
    });
  },
);

test('missing required arguments return only field names', async () => {
  const { ctx } = await fixture();
  expect(await runTool('lookup_order', {}, ctx)).toEqual({
    ok: false,
    error: 'INVALID_ARGUMENTS',
    message: 'Invalid or missing: orderNumber. Expected fields: orderNumber.',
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

test('all three tools expose strict function schemas with every field required', () => {
  const tools = toOpenAiTools();
  expect(tools).toHaveLength(3);
  expect(new Set(tools.map((tool) => tool.function.name)).size).toBe(3);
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

test('finish is no longer available', async () => {
  const { ctx } = await fixture();
  expect(await runTool('finish', {}, ctx)).toMatchObject({
    ok: false,
    error: 'UNKNOWN_TOOL',
  });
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

afterEach(() => vi.restoreAllMocks());

test('lookup normalizes whitespace and lowercase order numbers', async () => {
  const { ctx, orderId } = await fixture();
  await testDb
    .update(orders)
    .set({ orderNumber: 'DSP-0001' })
    .where(eq(orders.id, orderId));
  expect(
    await runTool('lookup_order', { orderNumber: ' dsp-0001 ' }, ctx),
  ).toMatchObject({ ok: true, data: { orderNumber: 'DSP-0001' } });
});

test('refund requests normalize whitespace and lowercase order numbers', async () => {
  const { ctx, orderId } = await fixture();
  await testDb
    .update(orders)
    .set({ orderNumber: 'DSP-0001' })
    .where(eq(orders.id, orderId));
  expect(
    await runTool(
      'request_refund',
      { orderNumber: ' dsp-0001 ', amountCents: 1000, reason: 'Damaged' },
      ctx,
    ),
  ).toMatchObject({ ok: true, data: { status: 'approved' } });
});

test('missing refund amount has an exact actionable message', async () => {
  const { ctx, orderNumber } = await fixture();
  expect(
    await runTool('request_refund', { orderNumber, reason: 'Damaged' }, ctx),
  ).toEqual({
    ok: false,
    error: 'INVALID_ARGUMENTS',
    message:
      'Invalid or missing: amountCents. Expected fields: orderNumber, amountCents, reason.',
  });
});

test('wrong argument type names the schema field without echoing its value', async () => {
  const { ctx, orderNumber } = await fixture();
  expect(
    await runTool(
      'request_refund',
      { orderNumber, amountCents: 'secret-value', reason: 'Damaged' },
      ctx,
    ),
  ).toEqual({
    ok: false,
    error: 'INVALID_ARGUMENTS',
    message:
      'Invalid or missing: amountCents. Expected fields: orderNumber, amountCents, reason.',
  });
});

test('extra arguments are rejected without naming the unexpected key', async () => {
  const { ctx, orderNumber } = await fixture();
  expect(
    await runTool(
      'request_refund',
      {
        orderNumber,
        amountCents: 1000,
        reason: 'Damaged',
        'secret-key': 'secret-value',
      },
      ctx,
    ),
  ).toEqual({
    ok: false,
    error: 'INVALID_ARGUMENTS',
    message:
      'Unexpected fields are not allowed. Expected fields: orderNumber, amountCents, reason.',
  });
});

test.each(['direct', 'cause'])(
  'logs only safe Postgres diagnostics from %s',
  async (location) => {
    const tool = agentTools.find(
      (candidate) => candidate.name === 'lookup_order',
    );
    if (!tool) throw new Error('Tool missing');
    const databaseError = Object.assign(new Error('secret-message'), {
      code: '23505',
      constraint: 'refunds_one_live_per_order',
      detail: 'secret-detail',
      query: 'secret-query',
      parameters: ['secret-parameter'],
    });
    const error =
      location === 'direct'
        ? databaseError
        : new Error('secret-wrapper', { cause: databaseError });
    vi.spyOn(tool, 'run').mockRejectedValueOnce(error);
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    const { ctx } = await fixture();
    expect(
      await runTool('lookup_order', { orderNumber: 'DSP-0001' }, ctx),
    ).toMatchObject({ ok: false, error: 'TOOL_FAILED' });
    expect(log).toHaveBeenCalledWith(
      {
        tool: 'lookup_order',
        err: {
          errorClass: 'Error',
          code: '23505',
          constraint: 'refunds_one_live_per_order',
        },
      },
      'Agent tool failed',
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret-');
  },
);

test('ordinary errors log their class and tool without exception contents', async () => {
  const tool = agentTools.find(
    (candidate) => candidate.name === 'lookup_order',
  );
  if (!tool) throw new Error('Tool missing');
  vi.spyOn(tool, 'run').mockRejectedValueOnce(new TypeError('secret-message'));
  const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  const { ctx } = await fixture();
  await runTool('lookup_order', { orderNumber: 'DSP-0001' }, ctx);
  expect(log).toHaveBeenCalledWith(
    { tool: 'lookup_order', err: { errorClass: 'TypeError' } },
    'Agent tool failed',
  );
});

test.each(['failed', 'rejected'] as const)(
  'request_refund with an earlier %s refund follows the code safety rule',
  async (status) => {
    const { ctx, orderId, orderNumber } = await fixture();
    await testDb.insert(refunds).values({
      orderId,
      complaintId: ctx.complaintId,
      amount: 1000,
      currency: 'usd',
      reason: 'Earlier attempt',
      status,
      decidedBy: 'agent',
      idempotencyKey: `earlier-${orderId}`,
    });
    const result = await runTool(
      'request_refund',
      { orderNumber, amountCents: 1000, reason: 'Damaged item' },
      ctx,
    );
    const rows = await testDb.select().from(refunds);
    if (status === 'failed') {
      expect(result).toMatchObject({
        ok: true,
        data: {
          escalated: true,
          reason:
            'An earlier refund on this order failed; a person should check it first.',
        },
      });
      expect(rows).toHaveLength(1);
      expect((await testDb.select().from(complaints))[0]?.status).toBe(
        'needs_human',
      );
      expect(await testDb.select().from(auditLog)).toMatchObject([
        {
          action: 'complaint.escalated',
          data: {
            reason:
              'An earlier refund on this order failed; a person should check it first.',
          },
        },
      ]);
      expect((await testDb.select().from(orders))[0]?.amountRefunded).toBe(0);
    } else {
      expect(result).toMatchObject({ ok: true, data: { status: 'approved' } });
      expect(rows).toHaveLength(2);
    }
  },
);
