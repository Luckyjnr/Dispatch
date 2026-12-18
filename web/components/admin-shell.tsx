import type { ReactNode } from 'react';
import { Sidebar } from './sidebar';
import { AccountMenu } from './account-menu';
import type { User } from '../lib/contracts';
export function AdminShell({
  title,
  subtitle,
  active,
  waiting,
  user,
  children,
}: {
  title: string;
  subtitle: string;
  active: 'refunds' | 'runs' | 'tests';
  waiting: number;
  user: User;
  children: ReactNode;
}) {
  return (
    <div className="dashboard-shell">
      <Sidebar active={active} waiting={waiting} />
      <main id="main" className="dashboard-main inbox-main">
        <header className="dashboard-header">
          <div>
            <p className="eyebrow">{subtitle}</p>
            <h1>{title}</h1>
          </div>
          <AccountMenu user={user} />
        </header>
        {user.role === 'viewer' && (
          <p className="admin-readonly">
            Demo account: you can look around but not approve or pay.
          </p>
        )}
        {children}
      </main>
    </div>
  );
}
