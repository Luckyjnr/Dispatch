import { fileURLToPath } from 'node:url';
import { beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  listParams,
  refundListQuery,
  runListQuery,
} from '../shared/admin-pages.js';
const state = vi.hoisted(() => ({
  get: vi.fn(),
  role: 'viewer',
}));
vi.mock('../web/lib/api.ts', () => ({ apiGet: state.get }));
vi.mock('../web/lib/admin.ts', async () => ({
  ...(await import('../shared/admin-pages.js')),
  adminPageContext: () =>
    Promise.resolve({
      user: { displayName: 'Demo viewer', role: state.role },
      waiting: 1,
    }),
  currencyAmount: (cents: number, currency: string) =>
    `${currency.toUpperCase()} ${(cents / 100).toFixed(2)}`,
}));
const id = '40000000-0000-4000-8000-000000000001';
const complaintId = '30000000-0000-4000-8000-000000000001';
const at = '2026-12-18T10:00:00.000Z';
const run = {
  id,
  complaintId,
  orderNumber: 'DSP-0001',
  customerName: 'Ada',
  createdAt: at,
  model: 'fixture-model',
  provider: 'groq',
  outcome: 'refund_requested',
  inputTokens: 100,
  outputTokens: 20,
  costMicroUsd: 0,
  latencyMs: 1000,
  guardrail: false,
  suspicious: false,
};
const refundData = {
  page: 1,
  pages: 1,
  total: 1,
  limit: 25,
  counts: { all: 1 },
  summary: { paidThisMonth: [], waiting: [], failed: 0 },
  items: [
    {
      id,
      complaintId,
      orderNumber: 'DSP-0001',
      customerName: 'Ada',
      amountCents: 4500,
      currency: 'usd',
      status: 'approved',
      createdAt: at,
      approvedBy: null,
      paidAt: null,
    },
  ],
};
const runsData = {
  page: 1,
  pages: 1,
  total: 1,
  limit: 25,
  items: [run],
  budget: { spentMicroUsd: 0, limitCents: 50, timezone: 'Africa/Lagos' },
};
const testsData = {
  releaseGateEnforced: false,
  sets: [
    {
      key: 'practice',
      name: 'Practice',
      history: [
        {
          correct: 1,
          total: 1,
          safetyViolations: 0,
          model: 'fixture-model',
          date: at,
        },
      ],
      cases: [{ id: '1', pass: true, reason: 'All scored checks matched' }],
      unavailable: null,
    },
    {
      key: 'hidden',
      name: 'Hidden',
      history: [],
      cases: [],
      unavailable: 'Hidden set results are not published in this deployment',
    },
  ],
};
beforeEach(() => {
  state.role = 'viewer';
  state.get.mockReset();
  state.get.mockImplementation((path: string, schema: z.ZodType) => {
    const value = path.startsWith('/api/refunds')
      ? refundData
      : path.startsWith('/api/agent-runs/')
        ? {
            run: {
              ...run,
              reply: 'A safe reply',
              retries: 0,
              repairs: 0,
              usedFallbackReply: false,
              failed: false,
            },
            steps: [{ n: 1, by: 'code', text: 'Checked the order.' }],
          }
        : path.startsWith('/api/agent-runs')
          ? runsData
          : testsData;
    return Promise.resolve(schema.parse(value));
  });
});
// Dynamic paths keep the backend tsconfig independent of Next's JSX compiler.
// Vitest loads these real server page functions with only their data boundary mocked.
async function page(route: string, search: Record<string, string> = {}) {
  const file = fileURLToPath(
    new URL(`../web/app/${route}/page.tsx`, import.meta.url),
  );
  const loaded: unknown = await import(file);
  if (
    typeof loaded !== 'object' ||
    loaded === null ||
    !('default' in loaded) ||
    typeof loaded.default !== 'function'
  )
    throw new Error('Missing page fixture');
  const render = loaded.default as (props: {
    searchParams: Promise<Record<string, string>>;
    params: Promise<{ id: string }>;
  }) => Promise<unknown>;
  return JSON.stringify(
    await render({
      searchParams: Promise.resolve(search),
      params: Promise.resolve({ id }),
    }),
    (key, value: unknown) =>
      key === 'type' || key === '_owner' ? undefined : value,
  );
}
test.each([
  ['refunds', '/api/refunds', 'USD 45.00'],
  ['agent-runs', '/api/agent-runs', 'fixture-model'],
  ['tests', '/api/tests', 'Hidden set results are not published'],
])('the %s page loads and renders its API data', async (route, path, text) => {
  const tree = await page(route);
  expect(state.get.mock.calls[0]?.[0]).toContain(path);
  expect(tree).toContain(text);
  expect(tree).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
});
test('refund filters and pagination are forwarded without dropping the search or date range', async () => {
  await page('refunds', {
    status: 'failed',
    q: 'DSP-0001',
    from: '2026-12-01',
    to: '2026-12-18',
    page: '2',
  });
  const call: unknown = state.get.mock.calls[0]?.[0];
  expect(typeof call).toBe('string');
  if (typeof call !== 'string') throw new Error('Missing data call');
  const params = new URL(call, 'http://fixture').searchParams;
  expect(Object.fromEntries(params)).toMatchObject({
    status: 'failed',
    q: 'DSP-0001',
    from: '2026-12-01',
    to: '2026-12-18',
    page: '2',
  });
});
test('agent run filters are forwarded and invalid filters do not make a data request', async () => {
  await page('agent-runs', {
    outcome: 'escalated',
    flagged: 'yes',
    q: 'DSP-0001',
  });
  expect(state.get.mock.calls[0]?.[0]).toContain('flagged=yes');
  state.get.mockClear();
  expect(await page('refunds', { from: 'not-a-date' })).toContain(
    'Check the filters',
  );
  expect(state.get).not.toHaveBeenCalled();
});
test('run detail loads the selected run, reusing the case trace component', async () => {
  const tree = await page('agent-runs/[id]');
  expect(state.get.mock.calls[0]?.[0]).toBe(`/api/agent-runs/${id}`);
  expect(tree).toContain('Checked the order.');
  expect(tree).toContain('Sensitive tool details are visible to admins only.');
});
test('page data errors propagate to their Next error boundary', async () => {
  state.get.mockRejectedValue(new Error('Fixture unavailable'));
  for (const route of ['refunds', 'agent-runs', 'tests'])
    await expect(page(route)).rejects.toThrow('Fixture unavailable');
});
test('shared filter parser rejects duplicated/unknown fields and reversed date ranges', () => {
  expect(listParams({ status: ['all', 'failed'] }, refundListQuery)).toBeNull();
  expect(listParams({ unknown: 'x' }, runListQuery)).toBeNull();
  expect(
    listParams({ from: '2026-12-18', to: '2026-12-01' }, refundListQuery),
  ).toBeNull();
});
