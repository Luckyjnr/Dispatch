import { afterEach, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { config } from '../src/config/env.js';
import { seedDatabase, seededComplaintIds } from '../src/db/seed.js';
import {
  agentRuns,
  auditLog,
  complaints,
  emails,
  llmCalls,
  refunds,
} from '../src/db/schema.js';
import {
  preparePublicDemo,
  publicDemoSummary,
} from '../src/demo/prepare-public-demo.js';
import { PublicDemoSafetyError } from '../src/demo/public-demo-options.js';
import { runAgent } from '../src/agent/run-agent.js';
import { testDb } from './db-helper.js';
import { FakeGateway } from './fakes/fake-gateway.js';
import { PublicDemoLlm } from './fakes/public-demo-llm.js';
const environment = {
  NODE_ENV: 'production',
  DEMO_MODE: true,
  STRIPE_SECRET_KEY: 'sk_test_fake_public_demo',
  MAIL_REDIRECT_TO: 'demo@example.test',
};
const args = ['--confirm-public-demo'];
const wait = () => Promise.resolve();
afterEach(() => vi.restoreAllMocks());
async function counts() {
  return {
    runs: (await testDb.select().from(agentRuns)).length,
    refunds: (await testDb.select().from(refunds)).length,
    emails: (await testDb.select().from(emails)).length,
    audits: (await testDb.select().from(auditLog)).length,
    calls: (await testDb.select().from(llmCalls)).length,
  };
}
test.each([
  { args: [], environment },
  { args, environment: { ...environment, DEMO_MODE: false } },
  { args, environment: { ...environment, NODE_ENV: 'development' } },
  {
    args,
    environment: {
      ...environment,
      STRIPE_SECRET_KEY: 'sk_live_fake_public_demo',
    },
  },
  { args, environment: { ...environment, MAIL_REDIRECT_TO: undefined } },
])(
  'refuses an unsafe invocation before any database changes',
  async (input) => {
    const llm = new PublicDemoLlm(),
      gateway = new FakeGateway();
    const before = await counts();
    await expect(
      preparePublicDemo({ ...input, llm, gateway, wait }),
    ).rejects.toBeInstanceOf(PublicDemoSafetyError);
    expect(await counts()).toEqual(before);
    expect(llm.extracts).toBe(0);
    expect(gateway.calls).toBe(0);
  },
);
test('uses the real agent and service, leaves delivery queued, and a second run creates nothing', async () => {
  await seedDatabase();
  const llm = new PublicDemoLlm(),
    gateway = new FakeGateway();
  const result = await preparePublicDemo({
    args,
    environment,
    llm,
    gateway,
    wait,
  });
  expect(result).toMatchObject({
    processed: 20,
    paid: 1,
    waitingForApproval: 1,
    budgetReached: false,
  });
  expect(result.escalated).toBeGreaterThan(0);
  expect(result.costMicroUsd).toBeGreaterThan(0);
  expect(publicDemoSummary(result)).toContain('LLM cost $');
  expect(await testDb.select().from(agentRuns)).toHaveLength(20);
  expect(await testDb.select().from(refunds)).toHaveLength(3);
  expect(
    (await testDb.select().from(emails)).every(
      (row) => row.status === 'pending' && row.attempts === 0,
    ),
  ).toBe(true);
  const before = await counts(),
    calls = llm.extracts + llm.chats;
  const again = await preparePublicDemo({
    args,
    environment,
    llm,
    gateway,
    wait,
  });
  expect(again).toMatchObject({ processed: 0, paid: 0, costMicroUsd: 0 });
  expect(await counts()).toEqual(before);
  expect(llm.extracts + llm.chats).toBe(calls);
  expect(gateway.creates).toBe(1);
});
test('concurrent preparation cannot create duplicate runs or emails', async () => {
  await seedDatabase();
  const gateway = new FakeGateway();
  await Promise.all(
    [1, 2].map(() =>
      preparePublicDemo({
        args,
        environment,
        llm: new PublicDemoLlm(),
        gateway,
        wait,
      }),
    ),
  );
  expect(await testDb.select().from(agentRuns)).toHaveLength(20);
  const rows = await testDb.select().from(emails);
  expect(rows.filter((row) => row.kind === 'agent_reply')).toHaveLength(20);
  expect(new Set(rows.map((row) => row.dedupeKey)).size).toBe(rows.length);
  expect(gateway.creates).toBe(1);
});
test('a full daily budget stops before starting another complaint or model call', async () => {
  await seedDatabase();
  await testDb.insert(llmCalls).values({
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    inputTokens: 0,
    outputTokens: 0,
    costMicroUsd: config.LLM_DAILY_BUDGET_CENTS * 10000,
    purpose: 'agent',
  });
  const llm = new PublicDemoLlm();
  const result = await preparePublicDemo({
    args,
    environment,
    llm,
    gateway: new FakeGateway(),
    wait,
  });
  expect(result).toMatchObject({
    processed: 0,
    budgetReached: true,
    costMicroUsd: 0,
  });
  expect(llm.extracts).toBe(0);
  expect(await testDb.select().from(agentRuns)).toHaveLength(0);
  expect(await testDb.select().from(emails)).toHaveLength(0);
});
test('budget reached during extraction finishes the safe escalation then stops the batch', async () => {
  await seedDatabase();
  const llm = new PublicDemoLlm();
  const complete = llm.completeJson.bind(llm);
  vi.spyOn(llm, 'completeJson').mockImplementation(async (input) => {
    const response = await complete(input);
    await testDb.insert(llmCalls).values({
      provider: 'anthropic',
      model: llm.model,
      inputTokens: 0,
      outputTokens: 0,
      costMicroUsd: config.LLM_DAILY_BUDGET_CENTS * 10000,
      purpose: 'agent',
    });
    return response;
  });
  const result = await preparePublicDemo({
    args,
    environment,
    llm,
    gateway: new FakeGateway(),
    wait,
  });
  expect(result).toMatchObject({
    processed: 1,
    budgetReached: true,
    escalated: 1,
  });
  expect(llm.chats).toBe(0);
  expect(await testDb.select().from(agentRuns)).toMatchObject([
    { error: 'LLM_BUDGET_REACHED', outcome: 'escalated' },
  ]);
  expect(await testDb.select().from(emails)).toHaveLength(1);
  expect(
    await testDb.select().from(complaints).where(eq(complaints.status, 'new')),
  ).toHaveLength(19);
});
test('only seeded complaints are prepared; existing runs are preserved', async () => {
  await seedDatabase();
  const outsider = '30000000-0000-4000-8000-000000000099';
  await testDb
    .insert(complaints)
    .values({
      id: outsider,
      customerId: '10000000-0000-4000-8000-000000000001',
      body: 'An unrelated complaint.',
    });
  const first = seededComplaintIds[0];
  if (!first) throw new Error('Missing seed fixture');
  const llm = new PublicDemoLlm();
  await runAgent(first, llm, { onlyIfUnhandled: true });
  const result = await preparePublicDemo({
    args,
    environment,
    llm,
    gateway: new FakeGateway(),
    wait,
  });
  expect(result.processed).toBe(19);
  expect(
    await testDb
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.complaintId, outsider)),
  ).toHaveLength(0);
  expect(await testDb.select().from(agentRuns)).toHaveLength(20);
});
