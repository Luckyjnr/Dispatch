'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson } from '../lib/client-api';
import { initials } from '../lib/format';
import type { User } from '../lib/contracts';

export function AccountMenu({ user }: { user: User }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function signOut() {
    setPending(true);
    setError('');
    try {
      const result = await postJson('/api/auth/logout');
      if (!result.ok && result.status !== 401) {
        setError(result.message);
        return;
      }
      router.replace('/login');
      router.refresh();
    } catch {
      setError('Could not sign out. Please try again.');
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="account-menu">
      <summary aria-label={`Account menu for ${user.displayName}`}>
        <span className="avatar account-avatar">
          {initials(user.displayName)}
        </span>
      </summary>
      <div className="account-popover">
        <p>{user.displayName}</p>
        {user.role === 'admin' && user.email && <p>{user.email}</p>}
        <span className="eyebrow">{user.role}</span>
        <button
          type="button"
          className="button outline"
          disabled={pending}
          onClick={() => {
            void signOut();
          }}
        >
          {pending ? 'Signing out…' : 'Sign out'}
        </button>
        <p className="form-error" aria-live="polite">
          {error}
        </p>
      </div>
    </details>
  );
}
