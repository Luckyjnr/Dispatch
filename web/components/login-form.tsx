'use client';

import { safeSignInReturn } from '../../shared/sign-in-return';
import { useRef, useState, type SyntheticEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Icon } from './icons';
import { postJson } from '../lib/client-api';
import { userSchema } from '../lib/contracts';

export function LoginForm({ next = '/dashboard' }: { next?: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState<'login' | 'demo' | null>(null);
  const [error, setError] = useState('');
  async function login(
    email: string,
    password: string,
    mode: 'login' | 'demo',
  ) {
    if (pending) return;
    setPending(mode);
    setError('');
    try {
      const result = await postJson('/api/auth/login', { email, password });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (!userSchema.safeParse(result.data).success) {
        setError('Sign-in could not be confirmed. Please try again.');
        return;
      }
      router.replace(safeSignInReturn(next));
      router.refresh();
    } catch {
      setError('Could not connect. Check your connection and try again.');
    } finally {
      setPending(null);
    }
  }
  function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = data.get('email');
    const password = data.get('password');
    void login(
      typeof email === 'string' ? email : '',
      typeof password === 'string' ? password : '',
      'login',
    );
  }
  return (
    <form
      ref={form}
      onSubmit={submit}
      className="login-form up delay-1"
      aria-busy={pending !== null}
    >
      <div>
        <h2>Sign in</h2>
        <p>Welcome back. Your refunds desk is ready.</p>
      </div>
      <div className="form-field">
        <label htmlFor="email">Work email</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          placeholder="you@company.com"
          required
          maxLength={254}
          disabled={pending !== null}
        />
      </div>
      <div className="form-field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={1024}
          disabled={pending !== null}
        />
      </div>
      <div className="form-error" aria-live="polite" aria-atomic="true">
        {error}
      </div>
      <button
        type="submit"
        className="button dark login-submit"
        disabled={pending !== null}
      >
        {pending === 'login' ? 'Signing in…' : 'Sign in'}
        <Icon name="arrow" size={16} />
      </button>
      <button
        type="button"
        className="button mint demo-submit"
        disabled={pending !== null}
        onClick={() => {
          void login('demo@dispatch.local', 'dispatch-demo', 'demo');
        }}
      >
        {pending === 'demo'
          ? 'Opening the demo…'
          : 'Look around with the demo account'}
      </button>
      <p className="login-footer">
        New to Dispatch? <Link href="/#how">See how it works</Link>
      </p>
    </form>
  );
}
