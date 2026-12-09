import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { and, eq, gt } from 'drizzle-orm';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { config } from '../config/env.js';
import { db } from '../db/client.js';
import { users, sessions } from '../db/schema.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { ApiError } from './errors.js';

export type AuthUser = {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'viewer';
};
export type ApiEnv = {
  Variables: { user: AuthUser; sessionId: string };
  Bindings?: { incoming?: IncomingMessage };
};
const cookie = 'dispatch_session';
const lifetimeSeconds = 7 * 24 * 60 * 60;
const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'Lax' as const,
  path: '/',
  secure: config.NODE_ENV === 'production',
});
let dummyHash: Promise<string> | undefined;

export async function login(
  c: Context<ApiEnv>,
  email: string,
  password: string,
) {
  const [user] = await db.select().from(users).where(eq(users.email, email));
  // Perform the same expensive password check for an unknown account.
  const stored =
    user?.passwordHash ??
    (await (dummyHash ??= hashPassword('unused-dummy-login-password')));
  const matches = await verifyPassword(password, stored);
  if (!user || !matches)
    throw new ApiError(
      401,
      'INVALID_CREDENTIALS',
      'Email or password is wrong.',
    );
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + lifetimeSeconds * 1000);
  await db
    .insert(sessions)
    .values({ tokenHash: hashToken(token), userId: user.id, expiresAt });
  setCookie(c, cookie, token, {
    ...cookieOptions(),
    maxAge: lifetimeSeconds,
    expires: expiresAt,
  });
  return { displayName: user.displayName, role: user.role };
}

export const requireUser = createMiddleware<ApiEnv>(async (c, next) => {
  const token = getCookie(c, cookie);
  if (!token || !/^[a-f0-9]{64}$/.test(token))
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      role: users.role,
      sessionId: sessions.id,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        gt(sessions.expiresAt, new Date()),
      ),
    );
  if (!row)
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
  c.set('user', {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
  });
  c.set('sessionId', row.sessionId);
  await next();
});
export const requireAdmin = createMiddleware<ApiEnv>(async (c, next) => {
  if (c.get('user').role !== 'admin')
    throw new ApiError(
      403,
      'FORBIDDEN',
      'An administrator must perform this action.',
    );
  await next();
});
export async function logout(c: Context<ApiEnv>) {
  await db.delete(sessions).where(eq(sessions.id, c.get('sessionId')));
  deleteCookie(c, cookie, cookieOptions());
}

export function loginLimiter() {
  const attempts = new Map<string, { count: number; expires: number }>();
  return createMiddleware<ApiEnv>(async (c, next) => {
    const now = Date.now();
    for (const [ip, entry] of attempts)
      if (entry.expires <= now) attempts.delete(ip);
    // Use the TCP peer, never a spoofable forwarding header.
    const ip = c.env?.incoming?.socket.remoteAddress ?? 'unknown';
    const entry = attempts.get(ip) ?? {
      count: 0,
      expires: now + 15 * 60 * 1000,
    };
    if (entry.count >= 10 || (!attempts.has(ip) && attempts.size >= 10000)) {
      c.header(
        'Retry-After',
        String(Math.max(1, Math.ceil((entry.expires - now) / 1000))),
      );
      throw new ApiError(
        429,
        'RATE_LIMITED',
        'Too many sign-in attempts. Try again in 15 minutes.',
      );
    }
    entry.count += 1;
    attempts.set(ip, entry);
    await next();
  });
}
