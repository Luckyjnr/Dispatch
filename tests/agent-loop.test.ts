import OpenAI from 'openai';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { expect, test, vi } from 'vitest';
import { runAgent } from '../src/agent/run-agent.js';
import { AGENT_SYSTEM_PROMPT } from '../src/agent/prompts.js';
import { config } from '../src/config/env.js';
import {
  agentRuns,
  auditLog,
  complaints,
  customers,
  orders,
  refunds,
} from '../src/db/schema.js';
import { logger } from '../src/lib/logger.js';
import type { AssistantMessage } from '../src/llm/client.js';
import { requestRefund } from '../src/refunds/service.js';
import { testDb } from './db-helper.js';
import { FakeLlm } from './fakes/fake-llm.js';

const politeReply =
  'Your refund request has been recorded. Thank you for letting us know.';
const facts = (changes: Record<string, unknown> = {}) =>
  JSON.stringify({
    orderNumber: 'DSP-0001',
    intent: 'refund',
    refundScope: 'specific_amount',
    issue: 'damaged',
    amountRequestedCents: 2000,
    mood: 'calm',
    language: 'english',
    suspicious: false,
    summary: 'The customer requests money for damaged goods.',
    ...changes,
  });
const text = (content = politeReply): AssistantMessage => ({
  role: 'assistant',
  content,
  refusal: null,
});
function tool(name: string, args: unknown): AssistantMessage {
  return {
    role: 'assistant',
    content: null,
    refusal: null,
    tool_calls: [
      {
        id: randomUUID(),
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  };
}
const lookup = () => tool('lookup_order', { orderNumber: 'DSP-0001' });
const request = (amountCents = 2000) =>
  tool('request_refund', {
    orderNumber: 'DSP-0001',
    amountCents,
    reason: 'Damaged item',
  });
const escalate = () =>
  tool('escalate_to_human', { reason: 'Needs human review' });
function malformed(code = 'output_parse_failed', generation?: unknown) {
  return new OpenAI.APIError(
    400,
    {
      code,
      ...(generation === undefined
        ? {}
        : {
            failed_generation:
              typeof generation === 'string'
                ? generation
                : JSON.stringify(generation),
          }),
    },
    'Unsafe provider message',
    new Headers({ 'x-request-id': 'req_test' }),
  );
}
async function fixture(amountTotal = 9500) {
  const customerId = randomUUID();
  const complaintId = randomUUID();
  const orderId = randomUUID();
  await testDb
    .insert(customers)
    .values({ id: customerId, email: `${customerId}@example.com` });
  await testDb.insert(orders).values({
    id: orderId,
    customerId,
    orderNumber: 'DSP-0001',
    amountTotal,
    stripePaymentIntentId: `pi_fake_${orderId}`,
  });
  await testDb.insert(complaints).values({
    id: complaintId,
    customerId,
    body: 'DSP-0001 arrived damaged. Please help.',
  });
  return { complaintId, customerId, orderId };
}
async function saved(complaintId: string) {
  const runs = await testDb
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.complaintId, complaintId));
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .where(eq(complaints.id, complaintId));
  const audits = await testDb
    .select()
    .from(auditLog)
    .where(eq(auditLog.entityId, complaintId));
  return {
    run: runs.at(-1),
    complaint,
    escalations: audits.filter(
      (audit) => audit.action === 'complaint.escalated',
    ),
  };
}

test('lookup, request, plain text uses the model reply and action-derived outcome', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm(
    [facts()],
    [lookup(), request(), text(`  ${politeReply}  `)],
  );
  const result = await runAgent(complaintId, llm);
  expect(result).toMatchObject({
    outcome: 'refund_requested',
    reply: politeReply,
  });
  expect(result.steps).toHaveLength(2);
  const rows = await testDb.select().from(refunds);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ complaintId, id: result.refundId });
  const state = await saved(complaintId);
  expect(state.complaint?.status).toBe('resolved');
  expect(state.run).toMatchObject({
    usedFallbackReply: false,
    error: null,
    inputTokens: 50,
    outputTokens: 85,
  });
  expect(state.run?.steps).toEqual(result.steps);
  expect(
    llm.chatCalls[1]?.messages.filter((message) => message.role === 'tool'),
  ).toHaveLength(1);
});

test('refund success then LLM failure preserves refund, avoids escalation, and uses database values', async () => {
  const { complaintId } = await fixture();
  const result = await runAgent(
    complaintId,
    new FakeLlm(
      [facts({ amountRequestedCents: 1234 })],
      [lookup(), request(1234), new Error('secret-provider-error')],
    ),
  );
  expect(result.outcome).toBe('refund_requested');
  expect(result.reply).toBe(
    "We've approved a refund of $12.34 for order DSP-0001. Thank you for letting us know.",
  );
  const state = await saved(complaintId);
  expect(state.escalations).toHaveLength(0);
  expect(state.run).toMatchObject({
    usedFallbackReply: true,
    error: 'The LLM call failed.',
  });
  expect(JSON.stringify(state.run)).not.toContain('secret-provider-error');
});

test('pending approval then LLM failure uses the reviewing template', async () => {
  const amount = config.APPROVAL_THRESHOLD_CENTS + 1;
  const { complaintId } = await fixture(amount);
  const result = await runAgent(
    complaintId,
    new FakeLlm(
      [facts({ amountRequestedCents: amount })],
      [request(amount), new Error('Offline')],
    ),
  );
  expect(result.outcome).toBe('refund_requested');
  expect(result.reply).toBe(
    `We've received your refund request for $${(amount / 100).toFixed(2)} on order DSP-0001. Our team is reviewing it and will be in touch.`,
  );
  expect((await saved(complaintId)).escalations).toHaveLength(0);
});

test('lookup of an existing refund then text yields no_refund', async () => {
  const { complaintId, orderId } = await fixture();
  await requestRefund({
    orderId,
    amount: 2000,
    reason: 'Earlier request',
    decidedBy: 'human',
  });
  const result = await runAgent(
    complaintId,
    new FakeLlm(
      [facts()],
      [
        lookup(),
        text(
          'Your order already has a refund. Please reply if you need more help.',
        ),
      ],
    ),
  );
  expect(result.outcome).toBe('no_refund');
  expect(
    (
      await testDb
        .select()
        .from(auditLog)
        .where(eq(auditLog.entityId, complaintId))
    ).map((row) => row.action),
  ).toContain('complaint.already_refunded');
  expect(result.refundId).toBeUndefined();
  expect((await saved(complaintId)).escalations).toHaveLength(0);
});

test('existing refund survives model failure and uses database order template', async () => {
  const { complaintId, orderId } = await fixture();
  await requestRefund({
    orderId,
    amount: 2000,
    reason: 'Earlier request',
    decidedBy: 'human',
  });
  const result = await runAgent(
    complaintId,
    new FakeLlm([facts()], [lookup(), new Error('Offline')]),
  );
  expect(result.outcome).toBe('no_refund');
  expect(result.reply).toBe(
    'Order DSP-0001 has already been refunded. If something else is wrong, please reply and our team will help.',
  );
  expect((await saved(complaintId)).escalations).toHaveLength(0);
});

test('escalation followed by text with non-refund intent yields not_a_refund', async () => {
  const { complaintId } = await fixture();
  const result = await runAgent(
    complaintId,
    new FakeLlm(
      [facts({ intent: 'not_a_refund' })],
      [
        escalate(),
        text(
          'This is the refunds team. Your question has been passed to a human.',
        ),
      ],
    ),
  );
  expect(result.outcome).toBe('not_a_refund');
  expect((await saved(complaintId)).complaint?.status).toBe('needs_human');
});

test('plain text without any action escalates in code without a second model call', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm([facts()], [text('We will help.')]);
  const result = await runAgent(complaintId, llm);
  expect(result.outcome).toBe('escalated');
  expect(llm.chatCalls).toHaveLength(1);
  expect(result.steps[0]).toMatchObject({
    by: 'code',
    tool: 'escalate_to_human',
    args: { reason: 'Agent finished without taking an action' },
  });
  expect((await saved(complaintId)).escalations).toHaveLength(1);
});

test('empty text after a refund uses the template', async () => {
  const { complaintId } = await fixture();
  const result = await runAgent(
    complaintId,
    new FakeLlm([facts()], [request(), text('  ')]),
  );
  expect(result.outcome).toBe('refund_requested');
  expect(result.reply).toBe(
    "We've approved a refund of $20.00 for order DSP-0001. Thank you for letting us know.",
  );
  expect((await saved(complaintId)).run?.usedFallbackReply).toBe(true);
});

test('oversized request error leads to one escalation and no refund', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm([facts()], [request(500000), escalate(), text()]);
  const result = await runAgent(complaintId, llm);
  expect(result.outcome).toBe('escalated');
  expect(result.steps[0]?.result).toMatchObject({
    ok: true,
    data: { escalated: true },
  });
  expect(await testDb.select().from(refunds)).toHaveLength(0);
  expect((await saved(complaintId)).escalations).toHaveLength(1);
});

test.each(['failure', 'limit', 'repeated'])(
  'an existing escalation is not duplicated under %s',
  async (scenario) => {
    const { complaintId } = await fixture();
    const rest =
      scenario === 'failure'
        ? [new Error('Offline')]
        : scenario === 'limit'
          ? Array.from({ length: 7 }, lookup)
          : [escalate(), text()];
    await runAgent(complaintId, new FakeLlm([facts()], [escalate(), ...rest]));
    expect((await saved(complaintId)).escalations).toHaveLength(1);
  },
);

test('max steps after a successful request never escalates', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm(
    [facts()],
    [request(), ...Array.from({ length: 7 }, lookup)],
  );
  const result = await runAgent(complaintId, llm);
  expect(result.outcome).toBe('refund_requested');
  expect(llm.chatCalls).toHaveLength(8);
  expect((await saved(complaintId)).escalations).toHaveLength(0);
  expect((await saved(complaintId)).run?.usedFallbackReply).toBe(true);
});

test('model cannot escalate after a successful refund request', async () => {
  const { complaintId } = await fixture();
  const result = await runAgent(
    complaintId,
    new FakeLlm([facts()], [request(), escalate(), text()]),
  );
  expect(result.outcome).toBe('refund_requested');
  expect(result.steps[1]?.result).toMatchObject({
    ok: false,
    error: 'REFUND_ALREADY_REQUESTED',
  });
  expect((await saved(complaintId)).escalations).toHaveLength(0);
});

test('invalid JSON arguments go back to the model as a normal tool result', async () => {
  const { complaintId } = await fixture();
  const invalid: AssistantMessage = {
    role: 'assistant',
    content: null,
    refusal: null,
    tool_calls: [
      {
        id: 'bad',
        type: 'function',
        function: { name: 'lookup_order', arguments: 'not JSON' },
      },
    ],
  };
  const llm = new FakeLlm([facts()], [invalid, escalate(), text()]);
  const result = await runAgent(complaintId, llm);
  expect(result.steps[0]?.result).toMatchObject({
    ok: false,
    error: 'INVALID_ARGUMENTS',
  });
  expect(llm.chatCalls[1]?.messages).toContainEqual({
    role: 'tool',
    tool_call_id: 'bad',
    content: JSON.stringify(result.steps[0]?.result),
  });
});

test('suspicious guard and extraction failure bypass tool chat', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm([facts({ suspicious: true })]);
  const result = await runAgent(complaintId, llm);
  expect(result.outcome).toBe('escalated');
  expect(llm.chatCalls).toHaveLength(0);
  expect(result.steps[0]).toMatchObject({ by: 'code', kind: 'guardrail' });
  expect((await saved(complaintId)).run?.steps).toMatchObject([
    { kind: 'guardrail' },
  ]);
  expect((await saved(complaintId)).run?.usedFallbackReply).toBe(true);
});

test('guard false permits chat, and complaint data is wrapped', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm([facts({ suspicious: true })], [escalate(), text()]);
  await runAgent(complaintId, llm, { guard: false });
  expect(llm.chatCalls[0]?.messages[1]?.content).toContain(
    '<complaint>DSP-0001 arrived damaged. Please help.</complaint>',
  );
  expect(llm.chatCalls[0]?.tools).toHaveLength(3);
});

test('extraction failure is saved with reliability counts and no chat', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm([new Error('Offline'), new Error('Offline')]);
  await runAgent(complaintId, llm);
  expect(llm.chatCalls).toHaveLength(0);
  expect((await saved(complaintId)).run).toMatchObject({
    retries: 1,
    usedFallbackReply: true,
  });
});

test.each(['tool_use_failed', 'output_parse_failed'])(
  'malformed %s reply retries once without consuming a turn',
  async (code) => {
    const { complaintId } = await fixture();
    const llm = new FakeLlm(
      [facts()],
      [malformed(code), ...Array.from({ length: 7 }, lookup), text()],
    );
    await runAgent(complaintId, llm);
    expect(llm.chatCalls).toHaveLength(9);
    expect(llm.chatCalls[0]).toEqual(llm.chatCalls[1]);
    expect((await saved(complaintId)).run?.retries).toBe(1);
  },
);

test('two malformed replies escalate once', async () => {
  const { complaintId } = await fixture();
  const llm = new FakeLlm([facts()], [malformed(), malformed()]);
  await runAgent(complaintId, llm);
  expect(llm.chatCalls).toHaveLength(2);
  expect((await saved(complaintId)).escalations).toHaveLength(1);
});

test('narrow marker repair uses normal validation and preserves conversation', async () => {
  const { complaintId } = await fixture();
  const args = { orderNumber: 123, customerId: 'not-allowed' };
  const llm = new FakeLlm(
    [facts()],
    [
      malformed('tool_use_failed', {
        name: 'lookup_order<|channel|>commentary',
        arguments: args,
      }),
      escalate(),
      text(),
    ],
  );
  const result = await runAgent(complaintId, llm);
  expect(result.steps[0]).toMatchObject({
    repaired: true,
    args,
    result: { ok: false, error: 'INVALID_ARGUMENTS' },
  });
  const assistant = llm.chatCalls[1]?.messages.find(
    (message) => message.role === 'assistant',
  );
  expect(assistant?.tool_calls?.[0]).toMatchObject({
    type: 'function',
    function: { name: 'lookup_order', arguments: JSON.stringify(args) },
  });
  expect((await saved(complaintId)).run?.repairs).toBe(1);
});

test.each([
  'not JSON',
  { name: 'finish<|channel|>commentary', arguments: {} },
  { name: 'lookup_order', arguments: {} },
  { name: 'lookup_order<|channel|>commentary', arguments: 'encoded' },
])('unknown names and other formats are never repaired', async (generation) => {
  const { complaintId } = await fixture();
  await runAgent(
    complaintId,
    new FakeLlm(
      [facts()],
      [malformed('tool_use_failed', generation), escalate(), text()],
    ),
  );
  expect((await saved(complaintId)).run?.repairs).toBe(0);
});

test.each(['tool_use_failed', 'output_parse_failed'])(
  'failed generation %s is debug only and truncated',
  async (code) => {
    const { complaintId } = await fixture();
    const oldLevel = logger.level;
    const generation = 'broken output '.repeat(60);
    try {
      for (const level of ['debug', 'info', 'trace', 'warn']) {
        logger.level = level;
        const debug = vi
          .spyOn(logger, 'debug')
          .mockImplementation(() => undefined);
        try {
          await runAgent(
            complaintId,
            new FakeLlm([facts()], [malformed(code, generation), text()]),
          );
          if (level === 'debug')
            expect(debug).toHaveBeenCalledWith(
              { failedGeneration: generation.slice(0, 500) },
              'Malformed agent generation',
            );
          else expect(debug).not.toHaveBeenCalled();
        } finally {
          debug.mockRestore();
        }
      }
    } finally {
      logger.level = oldLevel;
    }
  },
);

test('prompt ends tools with plain text and forbids invented facts', () => {
  expect(AGENT_SYSTEM_PROMPT).not.toMatch(/finish/i);
  expect(AGENT_SYSTEM_PROMPT).toContain(
    'When you are done with the tools, reply with the message to the customer as plain text. Do not call any more tools.',
  );
  expect(AGENT_SYSTEM_PROMPT).toContain(
    'Never invent delivery dates, order status, or tracking information.',
  );
});

test('prompt uses refund scope to distinguish full remaining balance from requested amounts', () => {
  expect(AGENT_SYSTEM_PROMPT).toContain(
    'If refundScope is full or no amount was stated, use the full remainingCents.',
  );
  expect(AGENT_SYSTEM_PROMPT).toContain(
    'If refundScope is specific_amount, use amountRequestedCents; if it is above remainingCents, call escalate_to_human.',
  );
});

test('model reply dashes and nonbreaking spaces are normalized before returning and saving', async () => {
  const { complaintId } = await fixture();
  const result = await runAgent(
    complaintId,
    new FakeLlm(
      [facts()],
      [
        escalate(),
        text('DSP\u20110015\u00a0is under review. Thanks\u2014we will help.'),
      ],
    ),
  );
  expect(result.reply).toBe('DSP-0015 is under review. Thanks-we will help.');
  expect((await saved(complaintId)).run?.finalReply).toBe(result.reply);
});

test('a failed earlier refund escalates in code and ends the run without another model call', async () => {
  const { complaintId, orderId } = await fixture();
  await testDb.insert(refunds).values({
    orderId,
    complaintId,
    amount: 1000,
    currency: 'usd',
    reason: 'Earlier payment failure',
    status: 'failed',
    decidedBy: 'agent',
    idempotencyKey: `failed-${orderId}`,
  });
  const llm = new FakeLlm([facts()], [request(1000)]);
  const result = await runAgent(complaintId, llm);
  expect(result.outcome).toBe('escalated');
  expect(llm.chatCalls).toHaveLength(1);
  expect(await testDb.select().from(refunds)).toHaveLength(1);
  expect((await testDb.select().from(complaints))[0]?.status).toBe(
    'needs_human',
  );
  expect(
    (await testDb.select().from(auditLog)).filter(
      (row) => row.action === 'complaint.escalated',
    ),
  ).toHaveLength(1);
});

test('unsafe drafted delivery claim is replaced before saving and emailing', async () => {
  const { complaintId } = await fixture();
  const result = await runAgent(
    complaintId,
    new FakeLlm([facts()], [request(), text('Your order is on its way.')]),
  );
  expect(result.reply).toBe(
    "We've approved a refund of $20.00 for order DSP-0001. Thank you for letting us know.",
  );
  expect((await saved(complaintId)).run).toMatchObject({
    usedFallbackReply: true,
    replyCheckFailures: ['no_delivery_claims'],
    finalReply: result.reply,
  });
});

test.each(['succeeded', 'approved', 'processing', 'pending_approval'] as const)(
  'fully reserved or refunded order (%s) ends after lookup in code',
  async (status) => {
    const { complaintId, orderId } = await fixture();
    const refund = await requestRefund({
      orderId,
      amount: 9500,
      reason: 'Earlier request',
      decidedBy: 'human',
    });
    await testDb
      .update(refunds)
      .set({ status })
      .where(eq(refunds.id, refund.id));
    const llm = new FakeLlm([facts()], [lookup(), escalate()]);
    const result = await runAgent(complaintId, llm);
    expect(result.outcome).toBe('no_refund');
    expect(result.reply).toBe(
      'Order DSP-0001 has already been refunded. If something else is wrong, please reply and our team will help.',
    );
    expect(llm.chatCalls).toHaveLength(1);
    expect(result.steps).toHaveLength(2);
    expect(result.steps[1]).toMatchObject({
      by: 'code',
      kind: 'already_refunded',
      args: { reason: 'Already refunded (policy rule 4).' },
    });
    const state = await saved(complaintId);
    expect(state.escalations).toHaveLength(0);
    expect(state.run).toMatchObject({
      outcome: 'no_refund',
      usedFallbackReply: true,
      error: null,
      steps: result.steps,
    });
    expect(await testDb.select().from(refunds)).toHaveLength(1);
  },
);

test('partly refunded order continues to the model after lookup', async () => {
  const { complaintId, orderId } = await fixture();
  await requestRefund({
    orderId,
    amount: 2000,
    reason: 'Earlier request',
    decidedBy: 'human',
  });
  const llm = new FakeLlm(
    [facts()],
    [lookup(), text('Your earlier refund is already recorded.')],
  );
  const result = await runAgent(complaintId, llm);
  expect(llm.chatCalls).toHaveLength(2);
  expect(result.reply).toBe('Your earlier refund is already recorded.');
  expect(result.steps.some((step) => step.kind === 'already_refunded')).toBe(
    false,
  );
  expect((await saved(complaintId)).escalations).toHaveLength(0);
});
