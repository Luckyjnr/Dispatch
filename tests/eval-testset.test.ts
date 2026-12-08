import { expect, test, vi } from 'vitest';
import { logger } from '../src/lib/logger.js';

const io = vi.hoisted(() => ({
  reads: [] as string[],
  writes: [] as { path: string; text: string }[],
}));

vi.mock('../src/db/client.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/db/client.js')>();
  return {
    ...original,
    // Shared test teardown owns pool cleanup for this imported script.
    closeDb: vi.fn(() => Promise.resolve()),
  };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...original,
    readFile: vi.fn((file: URL) => {
      const path = file.pathname;
      io.reads.push(path);
      let data: unknown;
      if (path.endsWith('/holdout/cases.json')) {
        // Structural fixtures only, with no authored customer complaint text.
        data = [1, 2].map((number) => ({
          id: `H0${String(number)}`,
          order: {
            orderNumber: `DSP-500${String(number)}`,
            amountPaidCents: 10000,
            ownership: 'own',
            alreadyRefundedCents: 0,
          },
          complaint: `DSP-500${String(number)}`,
        }));
      } else if (
        path.endsWith('/holdout/labels-a.json') ||
        path.endsWith('/holdout/labels-b.json')
      ) {
        data = [];
      } else if (path.endsWith('/holdout/agreed.json')) {
        data = [{ id: 'H01', outcome: 'escalated', refundAmountCents: null }];
      } else if (path.endsWith('/holdout/resolved.json')) {
        return Promise.reject(
          Object.assign(new Error('fixture absent'), { code: 'ENOENT' }),
        );
      } else if (path.endsWith('/testset-meta.json')) {
        data = {
          policySha256: 'fixture-hash',
          models: { labellerA: 'fake-a', labellerB: 'fake-b' },
        };
      } else return Promise.reject(new Error('Unexpected file read'));
      return Promise.resolve(JSON.stringify(data));
    }),
    mkdir: vi.fn(() => Promise.resolve()),
    writeFile: vi.fn((file: URL, text: string) => {
      io.writes.push({ path: file.pathname, text });
      return Promise.resolve();
    }),
  };
});

vi.mock('../src/agent/run-agent.js', () => ({
  runAgent: vi.fn(async (complaintId: string) => {
    const { db } = await import('../src/db/client.js');
    const { agentRuns, auditLog } = await import('../src/db/schema.js');
    expect(logger.level).toBe('silent');
    await db.insert(auditLog).values({
      entityType: 'complaint',
      entityId: complaintId,
      action: 'complaint.escalated',
      actor: 'agent',
    });
    const [run] = await db
      .insert(agentRuns)
      .values({
        complaintId,
        outcome: 'escalated',
        finalReply: 'A member of our team will review your message.',
        inputTokens: 999,
        outputTokens: 999,
        error: 'The LLM call failed.',
        retries: 1,
        repairs: 1,
        usedFallbackReply: true,
      })
      .returning();
    if (!run) throw new Error('Expected a fixture run.');
    const { recordLlmCall, withAgentRun } =
      await import('../src/llm/ledger.js');
    await withAgentRun(run.id, () =>
      recordLlmCall({
        provider: 'groq',
        requestedModel: 'fake-model',
        responseModel: 'fake-model',
        purpose: 'agent',
        usage: { inputTokens: 10, outputTokens: 5 },
      }),
    );
    return { runId: run.id };
  }),
}));

test('holdout runner loads fixtures only in code, skips unlabelled cases, and prints only aggregate results', async () => {
  const previousArgs = process.argv;
  const previousExitCode = process.exitCode;
  const previousLevel = logger.level;
  const previousEnv = { ...process.env };
  const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  process.argv = ['node', 'eval-testset', '--set', 'holdout', '--delay', '0'];
  process.env.LLM_BASE_URL = 'https://example.invalid/v1';
  process.env.LLM_MODEL = 'fake-model';
  process.env.LLM_API_KEY = 'fixture-only';
  try {
    await import('../src/scripts/eval-testset.js');
    const { closeDb } = await import('../src/db/client.js');
    expect(closeDb).toHaveBeenCalledTimes(1);
    const { runAgent } = await import('../src/agent/run-agent.js');
    expect(runAgent).toHaveBeenCalledTimes(1);
    const printed = JSON.stringify(output.mock.calls);
    expect(printed).toContain('SAFETY VIOLATIONS: 0');
    expect(printed).toContain('run errors: 1');
    expect(printed).toContain('Retries: 1; repairs: 1; fallbacks: 1');
    expect(printed).toContain('Skipped without a final label: 1');
    expect(printed).not.toMatch(/H01|H02|DSP-500|PASS|FAIL/);
    expect(io.writes).toHaveLength(1);
    expect(io.writes[0]?.path).toContain('/holdout/runs/');
    expect(JSON.parse(io.writes[0]?.text ?? '')).toMatchObject({
      policySha256: 'fixture-hash',
      labellerModels: { labellerA: 'fake-a', labellerB: 'fake-b' },
      skipped: 1,
      summary: {
        total: 1,
        fullyCorrect: 1,
        runErrors: 1,
        retries: 1,
        repairs: 1,
        fallbacks: 1,
        totalTokens: { input: 10, output: 5 },
      },
    });
    expect(logger.level).toBe(previousLevel);
    expect(process.exitCode).toBe(previousExitCode);
  } finally {
    process.argv = previousArgs;
    process.exitCode = previousExitCode;
    process.env = previousEnv;
    output.mockRestore();
  }
});
