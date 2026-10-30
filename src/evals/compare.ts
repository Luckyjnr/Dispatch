import type { ComplaintFacts } from '../agent/complaint-facts.js';

export const scoredFields = [
  'orderNumber',
  'intent',
  'refundScope',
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

// Extraction failures are not consistent answers; mood and summary are unscored.
export function hasConsistentScoredAnswers(
  answers: readonly (ExpectedFacts | null)[],
): boolean {
  const first = answers[0];
  return (
    first !== undefined &&
    first !== null &&
    answers.every(
      (answer) =>
        answer !== null &&
        scoredFields.every((field) => answer[field] === first[field]),
    )
  );
}
