import { expect, test } from 'vitest';
import { z } from 'zod';
import { EvalSetupError, parseEvalData } from '../src/evals/setup-error.js';

test('missing label fields identify the field and numbered complaint without echoing values', () => {
  const schema = z.record(
    z.string(),
    z.strictObject({
      refundScope: z.enum(['full', 'specific_amount', 'none']),
    }),
  );
  expect(() => parseEvalData(schema, { '4': {} }, 'labels.json', true)).toThrow(
    'labels.json is missing refundScope for complaint 4.',
  );
  expect(() =>
    parseEvalData(
      schema,
      { '4': { refundScope: 'private provider text' } },
      'labels.json',
      true,
    ),
  ).toThrow('labels.json has an invalid refundScope for complaint 4.');
});

test('untrusted field names and values are excluded from setup errors', () => {
  const schema = z.strictObject({ count: z.number() });
  try {
    parseEvalData(
      schema,
      { count: 1, 'private-field': 'private-value' },
      'fixture.json',
    );
    throw new Error('Expected validation failure');
  } catch (err) {
    expect(err).toBeInstanceOf(EvalSetupError);
    expect((err as Error).message).toBe(
      'fixture.json has an invalid structure.',
    );
  }
});
