import { expect, test } from 'vitest';
import { compareFacts, type ExpectedFacts } from '../src/evals/compare.js';

const expected: ExpectedFacts = {
  orderNumber: 'DSP-0001',
  intent: 'refund',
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
