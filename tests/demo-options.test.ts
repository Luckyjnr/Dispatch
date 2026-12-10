import { expect, test } from 'vitest';
import { demoOptions, isLlmRunError } from '../src/scripts/demo-options.js';
test('demo uses a 15-second default and accepts a delay override', () => {
  expect(demoOptions([])).toEqual({ delayMs: 15000 });
  expect(demoOptions(['--delay', '20000'])).toEqual({ delayMs: 20000 });
  expect(demoOptions(['--delay', '0'])).toEqual({ delayMs: 0 });
});
test.each([
  ['--delay'],
  ['--delay', '-1'],
  ['--delay', '1.5'],
  ['--delay', '2147483648'],
  ['--other', '1'],
  ['--delay', '0', '--delay', '1'],
])('rejects malformed demo options %j', (...args) => {
  expect(() => demoOptions(args)).toThrow();
});
test('counts extraction and LLM failures without counting normal template replies or step limits', () => {
  expect(isLlmRunError('The LLM call failed.')).toBe(true);
  expect(isLlmRunError('Extraction failed: llm_error.')).toBe(true);
  expect(isLlmRunError('Extraction failed: invalid_output.')).toBe(true);
  expect(isLlmRunError(null)).toBe(false);
  expect(isLlmRunError('The agent reached the step limit.')).toBe(false);
});

test('Anthropic defaults to one second, Groq to fifteen seconds, and explicit delay wins', () => {
  expect(demoOptions([], 'anthropic').delayMs).toBe(1000);
  expect(demoOptions([], 'groq').delayMs).toBe(15000);
  expect(demoOptions(['--delay', '2500'], 'anthropic').delayMs).toBe(2500);
  expect(demoOptions(['--delay', '0'], 'anthropic').delayMs).toBe(0);
});
