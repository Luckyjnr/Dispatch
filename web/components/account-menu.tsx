'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson } from '../lib/client-api';
import { initials } from '../lib/format';
import type { User } from '../lib/contracts';

export function AccountMenu({ user }: { user: User }) {
  const router = useRouter();
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function outside(event: PointerEvent) {
      if (
        menu.current &&
        event.target instanceof Node &&
        !menu.current.contains(event.target)
      )
        menu.current.open = false;
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector('summary')?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, []);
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
    <details ref={menu} className="account-menu">
      <summary
        aria-label={`${initials(user.displayName)}: account menu for ${user.displayName}`}
      >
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
