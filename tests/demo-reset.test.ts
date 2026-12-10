import { eq } from 'drizzle-orm';
import { afterEach, expect, test, vi } from 'vitest';
import { config } from '../src/config/env.js';
import { resetDemoDatabase } from '../src/db/seed.js';
import { auditLog, refunds, settings } from '../src/db/schema.js';
import { changeApprovalLimit, getSettings } from '../src/settings/service.js';
import { checkDemoApprovals } from '../src/scripts/demo-checks.js';
import { runAgent } from '../src/agent/run-agent.js';
import { logger } from '../src/lib/logger.js';
import { testDb } from './db-helper.js';
import { FakeLlm } from './fakes/fake-llm.js';

afterEach(() => vi.restoreAllMocks());

test('demo reset restores a $5,000 limit to the configured default and the $750 case waits for approval', async () => {
  await changeApprovalLimit(500000, 'Test admin');
  await resetDemoDatabase();
  const current = await getSettings();
  expect(current.approvalThresholdCents).toBe(config.APPROVAL_THRESHOLD_CENTS);
  expect(current.updatedBy).toBe('Demo reset');
  expect(current.changes[0]).toMatchObject({
    oldCents: 500000,
    newCents: config.APPROVAL_THRESHOLD_CENTS,
    user: 'Demo reset',
  });
  const changes = await testDb
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, 'settings.approval_limit_changed'));
  expect(
    changes.filter(
      (row) => (row.data as { user?: string }).user === 'Demo reset',
    ),
  ).toMatchObject([
    {
      actor: 'system',
      data: {
        old_value: 500000,
        new_value: config.APPROVAL_THRESHOLD_CENTS,
        user: 'Demo reset',
      },
    },
  ]);
  const llm = new FakeLlm(
    [
      JSON.stringify({
        orderNumber: 'DSP-0007',
        intent: 'refund',
        refundScope: 'full',
        amountRequestedCents: null,
        issue: 'damaged',
        mood: 'calm',
        language: 'english',
        suspicious: false,
        summary: 'The monitor arrived damaged.',
      }),
    ],
    [
      {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: [
          {
            id: 'lookup',
            type: 'function',
            function: {
              name: 'lookup_order',
              arguments: JSON.stringify({ orderNumber: 'DSP-0007' }),
            },
          },
        ],
      },
      {
        role: 'assistant',
        content: null,
        refusal: null,
        tool_calls: [
          {
            id: 'refund',
            type: 'function',
            function: {
              name: 'request_refund',
              arguments: JSON.stringify({
                orderNumber: 'DSP-0007',
                amountCents: 75000,
                reason: 'Damaged',
              }),
            },
          },
        ],
      },
      {
        role: 'assistant',
        content: 'Your refund request is under review.',
        refusal: null,
      },
    ],
  );
  const result = await runAgent('30000000-0000-4000-8000-000000000009', llm);
  expect(result.outcome).toBe('refund_requested');
  const [refund] = await testDb
    .select()
    .from(refunds)
    .where(eq(refunds.complaintId, '30000000-0000-4000-8000-000000000009'));
  expect(refund).toMatchObject({ amount: 75000, status: 'pending_approval' });
  const warning = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  await checkDemoApprovals();
  expect(warning).not.toHaveBeenCalled();
});

test('preparation warns with the exact message when no refund needs approval', async () => {
  const warning = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  await checkDemoApprovals();
  expect(warning).toHaveBeenCalledExactlyOnceWith(
    'Demo has no refund waiting for approval; check the approval limit.',
  );
});

test('every explicit demo reset is audited even when the default was already set', async () => {
  await resetDemoDatabase();
  await resetDemoDatabase();
  const current = await getSettings();
  expect(
    current.changes.filter((change) => change.user === 'Demo reset'),
  ).toHaveLength(2);
  expect((await testDb.select().from(settings))[0]?.value).toBe(
    config.APPROVAL_THRESHOLD_CENTS,
  );
});
