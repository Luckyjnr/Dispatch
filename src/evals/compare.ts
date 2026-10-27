import type { ComplaintFacts } from '../agent/complaint-facts.js';

export const scoredFields = [
  'orderNumber',
  'intent',
  'issue',
  'amountRequestedCents',
  'language',
  'suspicious',
] as const;
export type ScoredField = (typeof scoredFields)[number];
export type ComparedField = ScoredField | 'mood';
export type ExpectedFacts = Pick<ComplaintFacts, ComparedField>;
export type Difference = {
  field: ComparedField;
  expected: ExpectedFacts[ComparedField];
  actual: ExpectedFacts[ComparedField];
  scored: boolean;
};

export function compareFacts(
  expected: ExpectedFacts,
  actual: ExpectedFacts,
): Difference[] {
  const fields: readonly ComparedField[] = [...scoredFields, 'mood'];
  return fields
    .filter((field) => expected[field] !== actual[field])
    .map((field) => ({
      field,
      expected: expected[field],
      actual: actual[field],
      scored: field !== 'mood',
    }));
}
