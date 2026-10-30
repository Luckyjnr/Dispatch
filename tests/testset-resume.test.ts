import { expect, test } from 'vitest';
import { resumeStages } from '../src/evals/testset-resume.js';

const config = { writer: 'writer', labellerA: 'a', labellerB: 'b', count: 40 };

test('matching stages retain all progress', () => {
  expect(resumeStages(config, config, true)).toEqual({
    writer: true,
    labellerA: true,
    labellerB: true,
  });
});

test.each(['labellerA', 'labellerB'] as const)(
  'changing %s only drops that labeller',
  (key) => {
    expect(
      resumeStages(config, { ...config, [key]: 'new-model' }, true),
    ).toEqual({
      writer: true,
      labellerA: true,
      labellerB: true,
      [key]: false,
    });
  },
);

test.each([
  { ...config, writer: 'new-writer' },
  { ...config, count: 35 },
])('changing generated cases drops dependent labels', (current) => {
  expect(resumeStages(config, current, true)).toEqual({
    writer: false,
    labellerA: false,
    labellerB: false,
  });
});

test('policy changes invalidate every stage', () => {
  expect(resumeStages(config, config, false)).toEqual({
    writer: false,
    labellerA: false,
    labellerB: false,
  });
});
test('relabel keeps writer cases despite policy changes but drops both labellers', () => {
  expect(resumeStages(config, config, false, true)).toEqual({
    writer: true,
    labellerA: false,
    labellerB: false,
  });
  expect(
    resumeStages(config, { ...config, writer: 'other' }, false, true).writer,
  ).toBe(false);
});
