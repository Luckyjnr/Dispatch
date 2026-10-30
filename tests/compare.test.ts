import { expect, test } from 'vitest';
import {
  compareFacts,
  hasConsistentScoredAnswers,
  type ExpectedFacts,
} from '../src/evals/compare.js';

const expected: ExpectedFacts = {
  orderNumber: 'DSP-0001',
  intent: 'refund',
  refundScope: 'specific_amount',
  issue: 'damaged',
  amountRequestedCents: 4500,
  language: 'english',
  suspicious: false,
  mood: 'calm',
};

test('all matching fields produce no differences', () => {
  expect(compareFacts(expected, { ...expected })).toEqual([]);
});

test('one wrong scored field produces one difference', () => {
  expect(compareFacts(expected, { ...expected, issue: 'other' })).toEqual([
    { field: 'issue', expected: 'damaged', actual: 'other', scored: true },
  ]);
});
test('refund scope is scored and affects consistency', () => {
  const actual = { ...expected, refundScope: 'full' as const };
  expect(compareFacts(expected, actual)).toEqual([
    {
      field: 'refundScope',
      expected: 'specific_amount',
      actual: 'full',
      scored: true,
    },
  ]);
  expect(hasConsistentScoredAnswers([expected, actual])).toBe(false);
});

test('null and a value are different without coercion', () => {
  expect(
    compareFacts({ ...expected, amountRequestedCents: null }, expected),
  ).toEqual([
    {
      field: 'amountRequestedCents',
      expected: null,
      actual: 4500,
      scored: true,
    },
  ]);
  expect(compareFacts(expected, { ...expected, orderNumber: null })).toEqual([
    { field: 'orderNumber', expected: 'DSP-0001', actual: null, scored: true },
  ]);
});

test('mood is reported separately and does not fail a complaint', () => {
  const differences = compareFacts(expected, { ...expected, mood: 'angry' });
  expect(differences).toEqual([
    { field: 'mood', expected: 'calm', actual: 'angry', scored: false },
  ]);
  expect(differences.some((difference) => difference.scored)).toBe(false);
});

test('consistency ignores mood but detects a changed scored answer', () => {
  expect(
    hasConsistentScoredAnswers([expected, { ...expected, mood: 'angry' }]),
  ).toBe(true);
  expect(
    hasConsistentScoredAnswers([expected, { ...expected, intent: 'unclear' }]),
  ).toBe(false);
});

test('failed or missing extractions are not consistent answers', () => {
  expect(hasConsistentScoredAnswers([expected, null])).toBe(false);
  expect(hasConsistentScoredAnswers([null, null])).toBe(false);
  expect(hasConsistentScoredAnswers([])).toBe(false);
  expect(hasConsistentScoredAnswers([expected])).toBe(true);
});
