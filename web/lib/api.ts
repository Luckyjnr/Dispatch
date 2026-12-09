import 'server-only';
import { signInPath } from '../../shared/sign-in-return';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { userSchema } from './contracts';

async function response(path: string) {
  const jar = await cookies();
  // Send only the session cookie, not unrelated application cookies.
  const token = jar.get('dispatch_session')?.value;
  const apiUrl = process.env.API_URL ?? 'http://localhost:4000';
  return fetch(new URL(path, apiUrl), {
    headers: token
      ? { Cookie: `dispatch_session=${encodeURIComponent(token)}` }
      : {},
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
}
export async function apiGet<T>(
  path: string,
  schema: z.ZodType<T>,
  returnTo?: string,
): Promise<T> {
  const result = await response(path);
  if (result.status === 401)
    redirect(returnTo ? signInPath(returnTo) : '/login');
  if (result.status === 404) notFound();
  if (!result.ok)
    throw new Error('Application data is temporarily unavailable.');
  const raw: unknown = await result.json();
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error('Dashboard data could not be loaded.');
  return parsed.data;
}
export async function currentUser() {
  const jar = await cookies();
  if (!jar.has('dispatch_session')) return null;
  const result = await response('/api/me');
  if (result.status === 401) return null;
  if (!result.ok) throw new Error('Sign-in status could not be checked.');
  const raw: unknown = await result.json();
  const parsed = userSchema.safeParse(raw);
  if (!parsed.success) throw new Error('Sign-in status could not be checked.');
  return parsed.data;
}
