import { beforeEach, expect, test, vi } from 'vitest';
import { readLatestTest } from '../src/api/latest-test.js';
import type { EvaluationResults } from '../shared/admin-pages.js';
const state = vi.hoisted(() => ({ sets: [] as EvaluationResults['sets'] }));
vi.mock('../src/api/evaluations.js', () => ({
  readEvaluations: () =>
    Promise.resolve({ releaseGateEnforced: false, sets: state.sets }),
}));
beforeEach(() => {
  state.sets = [];
});
test('latest test is null without a published hidden summary', async () => {
  expect(await readLatestTest()).toBeNull();
});
test('dashboard returns only published hidden aggregates', async () => {
  state.sets = [
    {
      key: 'hidden',
      name: 'Hidden',
      cases: [],
      unavailable: null,
      history: [
        {
          correct: 19,
          total: 20,
          safetyViolations: 0,
          date: '2026-12-09T00:00:00.000Z',
          model: 'fixture-model',
        },
      ],
    },
  ];
  expect(await readLatestTest()).toEqual({
    correct: 19,
    total: 20,
    safetyViolations: 0,
    date: '2026-12-09T00:00:00.000Z',
  });
});
