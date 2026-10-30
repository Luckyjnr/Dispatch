import { expect, test } from 'vitest';
import {
  labelsAgree,
  normalizeLabel,
  shuffleAndSplit,
  type AgreementLabel,
} from '../src/evals/testset.js';

// Minimal comparison fixtures only: no complaints, case labels, rationales, or
// policy-specific examples are authored here or read from generated datasets.
const answer: AgreementLabel = {
  outcome: 'escalated',
  refundAmountCents: null,
  needsApproval: false,
  policyUnclear: false,
};

test('identical clear comparison fields agree', () => {
  expect(labelsAgree(answer, { ...answer })).toBe(true);
});
test('any disagreement in a scored field fails agreement', () => {
  expect(labelsAgree(answer, { ...answer, outcome: 'no_refund' })).toBe(false);
  const refund = {
    ...answer,
    outcome: 'refund_requested' as const,
    refundAmountCents: 5000,
  };
  expect(labelsAgree(refund, { ...refund, refundAmountCents: 500 })).toBe(
    false,
  );
});
test('non-refund amounts and approval flags do not affect agreement', () => {
  const noRefund = { ...answer, outcome: 'no_refund' as const };
  expect(labelsAgree(noRefund, { ...noRefund, refundAmountCents: 0 })).toBe(
    true,
  );
  expect(labelsAgree(answer, { ...answer, needsApproval: true })).toBe(true);
  const refund = {
    ...answer,
    outcome: 'refund_requested' as const,
    refundAmountCents: 5000,
  };
  expect(labelsAgree(refund, { ...refund, needsApproval: true })).toBe(true);
});
test('dollars are rounded to cents and approval is computed only above the threshold', () => {
  const raw = {
    id: 'H01',
    outcome: 'refund_requested' as const,
    refundAmountDollars: 500,
    rules: [],
    policyUnclear: false,
    why: '',
  };
  expect(normalizeLabel(raw, 50000)).toMatchObject({
    refundAmountCents: 50000,
    needsApproval: false,
  });
  expect(
    normalizeLabel({ ...raw, refundAmountDollars: 500.01 }, 50000),
  ).toMatchObject({ refundAmountCents: 50001, needsApproval: true });
  expect(normalizeLabel({ ...raw, outcome: 'no_refund' }, 50000)).toMatchObject(
    { refundAmountCents: null, needsApproval: false },
  );
  expect(
    normalizeLabel({ ...raw, refundAmountDollars: 1.234 }, 50000)
      .refundAmountCents,
  ).toBe(123);
});
test('either unclear policy or absent answer fails agreement', () => {
  expect(labelsAgree({ ...answer, policyUnclear: true }, answer)).toBe(false);
  expect(labelsAgree(answer, { ...answer, policyUnclear: true })).toBe(false);
  expect(labelsAgree(undefined, answer)).toBe(false);
  expect(labelsAgree(answer, undefined)).toBe(false);
});
test('shuffle is reproducible, preserves input, and splits odd/even positions', () => {
  const ids = [1, 2, 3, 4, 5, 6];
  const result = shuffleAndSplit(ids);
  expect(shuffleAndSplit(ids)).toEqual(result);
  expect(ids).toEqual([1, 2, 3, 4, 5, 6]);
  expect(result.shuffled.toSorted()).toEqual(ids);
  expect(result.dev).toEqual([
    result.shuffled[0],
    result.shuffled[2],
    result.shuffled[4],
  ]);
  expect(result.holdout).toEqual([
    result.shuffled[1],
    result.shuffled[3],
    result.shuffled[5],
  ]);
  expect(result.dev.filter((id) => result.holdout.includes(id))).toEqual([]);
});
test('odd counts and empty input split correctly', () => {
  expect(shuffleAndSplit([1, 2, 3]).dev).toHaveLength(2);
  expect(shuffleAndSplit([1, 2, 3]).holdout).toHaveLength(1);
  expect(shuffleAndSplit([])).toEqual({ shuffled: [], dev: [], holdout: [] });
});
