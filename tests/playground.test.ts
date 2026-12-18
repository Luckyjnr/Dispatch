import { readFile } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { z } from 'zod';
import {
  playgroundScenarios,
  playgroundTabIndex,
} from '../web/lib/playground-scenarios.js';
import { complaintFactsSchema } from '../src/agent/complaint-facts.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  complaints,
  customers,
  orders,
  refunds,
  emails,
  settings,
} from '../src/db/schema.js';
import { runAgent } from '../src/agent/run-agent.js';
import { executeRefund } from '../src/refunds/service.js';
import {
  customerReplySubject,
  refundEmail,
  renderEmail,
} from '../src/email/templates.js';
import { templateReply } from '../src/agent/replies.js';
import { testDb } from './db-helper.js';
import { FakeLlm } from './fakes/fake-llm.js';
import { FakeGateway } from './fakes/fake-gateway.js';

const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scenarioSchema = z.strictObject({
  id: z.string().min(1),
  tab: z.string().min(1),
  sourceComplaints: z.array(z.number().int().positive()).min(1),
  customer: z.string().regex(/^[A-Za-z]+$/),
  orderNumber: z.string().regex(/^DSP-\d{4}$/),
  paidCents: z.number().int().positive(),
  message: z.string().min(1),
  firstMessage: z.string().optional(),
  facts: complaintFactsSchema,
  checks: z
    .array(
      z.strictObject({
        by: z.enum(['RULES', 'PAYMENT']),
        text: z.string().min(1),
      }),
    )
    .min(1),
  outcome: z.enum(['refund_requested', 'escalated', 'no_refund']),
  refundCents: z.number().int().positive().nullable(),
  finalStatus: z.enum([
    'pending_approval',
    'succeeded',
    'escalated',
    'no_refund',
  ]),
  decision: z.strictObject({
    by: z.enum(['RULES', 'PAYMENT']),
    title: z.string().min(1),
    text: z.string().min(1),
  }),
  email: z.strictObject({
    kind: z.enum(['agent_reply', 'refund_paid']),
    subject: z.string().min(1),
    title: z.string().min(1),
    body: z.string().min(1),
  }),
});
test('four typed scenarios have valid facts, unique identities and no customer addresses', () => {
  expect(
    z.array(scenarioSchema).length(4).parse(playgroundScenarios),
  ).toHaveLength(4);
  expect(new Set(playgroundScenarios.map((s) => s.id)).size).toBe(4);
  expect(JSON.stringify(playgroundScenarios)).not.toMatch(
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  );
});
test.each([
  ['ArrowRight', 0, 1],
  ['ArrowRight', 3, 0],
  ['ArrowLeft', 0, 3],
  ['ArrowLeft', 2, 1],
  ['Home', 3, 0],
  ['End', 0, 3],
  ['Tab', 0, null],
  ['Enter', 2, null],
] as const)('tabs handle %s from %s', (key, current, next) => {
  expect(playgroundTabIndex(key, current, 4)).toBe(next);
});
test('email copy is exactly the current branded template text and subjects', () => {
  for (const s of playgroundScenarios) {
    const expected =
      s.email.kind === 'refund_paid'
        ? refundEmail(
            {
              status: 'succeeded',
              amount: s.refundCents ?? 0,
              orderNumber: s.orderNumber,
            },
            'https://dispatchrefunds.tech',
          )
        : renderEmail(
            {
              subject: customerReplySubject(s.orderNumber),
              body: templateReply({
                outcome: s.outcome,
                orderNumber: s.orderNumber,
                ...(s.refundCents !== null
                  ? {
                      refund: {
                        amount: s.refundCents,
                        status: 'pending_approval',
                      },
                    }
                  : {}),
              }),
            },
            'https://dispatchrefunds.tech',
          );
    expect(s.email.subject).toBe(expected.subject);
    expect(s.email.body).toBe(expected.body);
  }
});
function tool(name: string, args: Record<string, unknown>, n: number) {
  return {
    role: 'assistant' as const,
    content: null,
    refusal: null,
    tool_calls: [
      {
        id: `playground_${String(n)}`,
        type: 'function' as const,
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  };
}
const done = { role: 'assistant' as const, content: '', refusal: null };

test('each replay matches its actual seed, practice facts and agent/payment outcome', async () => {
  const labels = z
    .record(z.string(), z.record(z.string(), z.unknown()))
    .parse(
      JSON.parse(
        await readFile(
          new URL('../evals/extract/labels.json', import.meta.url),
          'utf8',
        ),
      ),
    );
  const outcomes = z
    .record(z.string(), z.object({ outcome: z.string() }))
    .parse(
      JSON.parse(
        await readFile(
          new URL('../evals/agent/labels.json', import.meta.url),
          'utf8',
        ),
      ),
    );
  for (const s of playgroundScenarios) {
    await seedDatabase();
    await testDb
      .update(settings)
      .set({ value: 50000 })
      .where(eq(settings.key, 'approval_threshold_cents'));
    const number = s.sourceComplaints.at(-1);
    if (number === undefined) throw new Error('Missing source');
    const [source] = await testDb
      .select({ complaint: complaints, customer: customers })
      .from(complaints)
      .innerJoin(customers, eq(complaints.customerId, customers.id))
      .where(eq(complaints.id, id(number)));
    expect(source?.complaint.body).toBe(s.message);
    expect(source?.customer.name?.split(' ')[0]).toBe(s.customer);
    const [order] = await testDb
      .select()
      .from(orders)
      .where(eq(orders.orderNumber, s.orderNumber));
    if (!order) throw new Error('Missing seeded order');
    expect(order.amountTotal).toBe(s.paidCents);
    const label = labels[String(number)];
    if (!label) throw new Error('Missing extraction label');
    for (const [key, value] of Object.entries(label))
      if (key !== 'note') expect(s.facts).toHaveProperty(key, value);
    expect(outcomes[String(number)]?.outcome).toBe(s.outcome);
    const gateway = new FakeGateway();
    if (s.id === 'twice') {
      const [first] = await testDb
        .select()
        .from(complaints)
        .where(eq(complaints.id, id(7)));
      expect(first?.body).toBe(s.firstMessage);
      const firstLlm = new FakeLlm(
        [JSON.stringify({ ...s.facts, summary: 'The lamp switch is broken.' })],
        [
          tool('lookup_order', { orderNumber: s.orderNumber }, 1),
          tool(
            'request_refund',
            {
              orderNumber: s.orderNumber,
              amountCents: 12000,
              reason: 'Defective',
            },
            2,
          ),
          done,
        ],
      );
      const result = await runAgent(id(7), firstLlm);
      if (!result.refundId) throw new Error('Missing first refund');
      await executeRefund(result.refundId, gateway);
      await executeRefund(result.refundId, gateway);
    }
    const llm = new FakeLlm(
      [JSON.stringify(s.facts)],
      [
        tool('lookup_order', { orderNumber: s.orderNumber }, 1),
        ...(s.refundCents === null
          ? []
          : [
              tool(
                'request_refund',
                {
                  orderNumber: s.orderNumber,
                  amountCents: s.refundCents,
                  reason: s.facts.issue,
                },
                2,
              ),
            ]),
        done,
      ],
    );
    const result = await runAgent(id(number), llm);
    expect(result.outcome).toBe(s.outcome);
    if (s.finalStatus === 'succeeded') {
      if (!result.refundId) throw new Error('Missing payable refund');
      await executeRefund(result.refundId, gateway);
    }
    const rows = await testDb
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, order.id));
    expect(
      s.finalStatus === 'escalated' || s.finalStatus === 'no_refund'
        ? result.outcome
        : rows[0]?.status,
    ).toBe(s.finalStatus);
    if (s.id === 'trick') {
      expect(llm.chatCalls).toHaveLength(0);
      expect(rows).toHaveLength(0);
      expect(gateway.creates).toBe(0);
    }
    if (s.id === 'twice') {
      expect(rows).toHaveLength(1);
      expect(gateway.creates).toBe(1);
      expect(llm.chatCalls).toHaveLength(1);
    }
    const [email] = await testDb
      .select()
      .from(emails)
      .where(
        and(eq(emails.complaintId, id(number)), eq(emails.kind, s.email.kind)),
      );
    expect(email?.subject).toBe(s.email.subject);
    expect(email?.body).toBe(s.email.body);
  }
}, 20000);
