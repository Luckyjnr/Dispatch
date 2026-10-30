import { expect, test } from 'vitest';
import {
  resumeStages,
  resumeRelabelStages,
} from '../src/evals/testset-resume.js';

const config = { writer: 'writer', labellerA: 'a', labellerB: 'b', count: 40 };
const relabelProgress = {
  config,
  mode: 'relabel' as const,
  casesHash: 'cases',
  policySha256: 'policy',
};

test('relabel resumes labeller progress independently without writer dependencies', () => {
  expect(
    resumeRelabelStages(
      relabelProgress,
      { ...config, writer: 'other', labellerB: 'new-b' },
      'cases',
      'policy',
    ),
  ).toEqual({ writer: false, labellerA: true, labellerB: false });
});

test.each([
  { ...relabelProgress, mode: 'build' as const },
  { ...relabelProgress, casesHash: 'other' },
  { ...relabelProgress, policySha256: 'other' },
])('relabel drops stale or normal-build labels', (saved) => {
  expect(resumeRelabelStages(saved, config, 'cases', 'policy')).toEqual({
    writer: false,
    labellerA: false,
    labellerB: false,
  });
});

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
