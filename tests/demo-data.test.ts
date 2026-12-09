import { staffName, withoutStaffEmails } from '../src/auth/staff.js';
import { eq } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { demoDates, withDemoTime } from '../src/db/demo-dates.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  agentRuns,
  complaints,
  emails,
  refunds,
  users,
} from '../src/db/schema.js';
import { runAgent } from '../src/agent/run-agent.js';
import { executeRefund } from '../src/refunds/service.js';
import { config } from '../src/config/env.js';
import { testDb } from './db-helper.js';
import { FakeLlm } from './fakes/fake-llm.js';
import { FakeGateway } from './fakes/fake-gateway.js';
import { demoOptions } from '../src/scripts/demo-options.js';
import { stripeSyncOptions } from '../src/scripts/stripe-sync-options.js';

test.each(['2026-12-09T10:30:00Z', '2026-12-09T23:30:00Z'])(
  'demo dates use one clock over seven days, including today and yesterday (%s)',
  (time) => {
    const now = new Date(time),
      dates = demoDates(now);
    const date = (at: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(at);
    expect(
      dates.complaints.filter((at) => date(at) === date(now)),
    ).toHaveLength(4);
    expect(
      dates.complaints.filter(
        (at) => date(at) === date(new Date(now.getTime() - 86400000)),
      ),
    ).toHaveLength(4);
    expect(dates.refundedAt.getTime()).toBe(now.getTime() - 3 * 86400000);
    expect(dates.complaints[5]?.getTime()).toBeGreaterThan(
      dates.refundedAt.getTime(),
    );
    for (const [index, at] of dates.complaints.entries()) {
      expect(at.getTime()).toBeLessThanOrEqual(now.getTime());
      expect(at.getTime()).toBeGreaterThan(now.getTime() - 7 * 86400000);
      if (index > 0)
        expect(at.getTime()).toBeGreaterThan(
          dates.complaints[index - 1]?.getTime() ?? 0,
        );
    }
  },
);
test('seeded staff names and already-paid refund use the intended defaults and relative dates', async () => {
  const before = Date.now();
  await seedDatabase();
  const after = Date.now();
  const people = await testDb.select().from(users);
  expect(people.find((user) => user.role === 'admin')?.displayName).toBe(
    config.ADMIN_DISPLAY_NAME,
  );
  expect(people.find((user) => user.role === 'viewer')?.displayName).toBe(
    'Demo viewer',
  );
  const [refund] = await testDb.select().from(refunds);
  expect(refund?.createdAt.getTime()).toBeGreaterThanOrEqual(
    before - 3 * 86400000,
  );
  expect(refund?.createdAt.getTime()).toBeLessThanOrEqual(after - 3 * 86400000);
});
test('demo agent, refund and email creation dates follow the complaint without changing runtime clocks', async () => {
  await seedDatabase();
  const [complaint] = await testDb
    .select()
    .from(complaints)
    .orderBy(complaints.id)
    .limit(1);
  if (!complaint) throw new Error('Missing seed complaint');
  const llm = new FakeLlm(
    [
      JSON.stringify({
        orderNumber: 'DSP-0001',
        intent: 'refund',
        refundScope: 'full',
        amountRequestedCents: null,
        issue: 'damaged',
        mood: 'calm',
        language: 'english',
        suspicious: false,
        summary: 'The item arrived cracked.',
      }),
    ],
    [
      {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: [
          {
            id: 'demo_request',
            type: 'function',
            function: {
              name: 'request_refund',
              arguments: JSON.stringify({
                orderNumber: 'DSP-0001',
                amountCents: 4500,
                reason: 'Damaged',
              }),
            },
          },
        ],
      },
      { role: 'assistant', content: 'Your refund is approved.', refusal: null },
    ],
  );
  const result = await withDemoTime(complaint.createdAt, async () => {
    const run = await runAgent(complaint.id, llm);
    if (!run.refundId) throw new Error('Expected a demo refund');
    await executeRefund(run.refundId, new FakeGateway());
    return run;
  });
  const [run] = await testDb
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.id, result.runId));
  const [refund] = await testDb
    .select()
    .from(refunds)
    .where(eq(refunds.complaintId, complaint.id));
  const messages = await testDb
    .select()
    .from(emails)
    .where(eq(emails.complaintId, complaint.id));
  expect(run?.createdAt).toEqual(complaint.createdAt);
  expect(refund?.createdAt).toEqual(complaint.createdAt);
  expect(messages.length).toBeGreaterThanOrEqual(2);
  expect(
    messages.every(
      (row) => row.createdAt.getTime() === complaint.createdAt.getTime(),
    ),
  ).toBe(true);
  expect(refund?.updatedAt.getTime()).toBeLessThanOrEqual(Date.now());
  expect(refund?.updatedAt.getTime()).toBeGreaterThan(
    complaint.createdAt.getTime(),
  );
});
test('demo reset flags preserve synced payments and delegate delivery to the worker', () => {
  expect(demoOptions(['--skip-seed', '--worker-delivery'])).toEqual({
    delayMs: 15000,
    skipSeed: true,
    workerDelivery: true,
  });
  expect(stripeSyncOptions(['--fresh'])).toEqual({ fresh: true });
  expect(stripeSyncOptions([])).toEqual({ fresh: false });
  expect(() => stripeSyncOptions(['--unsafe'])).toThrow();
});

test('staff identities are scrubbed from nested raw results and keys without inferring names from emails', () => {
  const directory = new Map([['noah@example.test', 'Noah L.']]);
  expect(
    withoutStaffEmails(
      { raw: { 'noah@example.test': ['Approved by NOAH@example.test'] } },
      directory,
    ),
  ).toEqual({ raw: { 'Noah L.': ['Approved by Noah L.'] } });
  expect(staffName('noah@example.test', directory)).toBe('Noah L.');
  expect(staffName('deleted@example.test', directory)).toBe('Team member');
});
