import { expect, test } from 'vitest';
import { safeSignInReturn, signInPath } from '../shared/sign-in-return.js';

test.each([
  'https://evil.com',
  '//evil.com',
  '/\\evil.com',
  'javascript:alert(1)',
  '/%5cevil.com',
  '/%2fevil.com',
  '/%0a/evil.com',
  '/%252fevil.com',
  '/case/..//evil.com',
  undefined,
  ['//evil.com'],
])('unsafe sign-in destination %j falls back', (value) => {
  expect(safeSignInReturn(value)).toBe('/dashboard');
});
test('case destination survives sign-in including its query', () => {
  const path = '/inbox/30000000-0000-4000-8000-000000000001?from=email';
  expect(safeSignInReturn(path)).toBe(path);
  expect(
    new URL(signInPath(path), 'https://dispatch.test').searchParams.get('next'),
  ).toBe(path);
});
