import Link from 'next/link';
import { Brand } from './brand';
import { Icon, type IconName } from './icons';

const future: { label: string; icon: IconName }[] = [
  { label: 'Refunds', icon: 'refunds' },
  { label: 'Agent runs', icon: 'activity' },
  { label: 'Tests', icon: 'tests' },
];
export function Sidebar({
  active = 'overview',
  waiting,
}: {
  active?: 'overview' | 'inbox' | 'approvals' | 'settings';
  waiting?: number;
}) {
  return (
    <aside className="dashboard-sidebar">
      <Brand linked={false} markOnDark />
      <nav aria-label="Dashboard">
        <ul>
          <li>
            <Link
              href="/dashboard"
              className={`sidebar-link${active === 'overview' ? ' active' : ''}`}
              aria-current={active === 'overview' ? 'page' : undefined}
            >
              <Icon name="overview" />
              Overview
            </Link>
          </li>
          <li>
            <Link
              href="/inbox"
              className={`sidebar-link${active === 'inbox' ? ' active' : ''}`}
              aria-current={active === 'inbox' ? 'page' : undefined}
            >
              <Icon name="inbox" />
              Inbox
            </Link>
          </li>
          <li>
            <Link
              href="/inbox?status=waiting"
              className={`sidebar-link${active === 'approvals' ? ' active' : ''}`}
              aria-current={active === 'approvals' ? 'page' : undefined}
            >
              <Icon name="approvals" />
              Approvals{' '}
              {waiting !== undefined && (
                <small className={waiting > 0 ? 'waiting-count' : ''}>
                  {waiting}
                </small>
              )}
            </Link>
          </li>
          <li>
            <Link
              href="/settings"
              className={`sidebar-link${active === 'settings' ? ' active' : ''}`}
              aria-current={active === 'settings' ? 'page' : undefined}
            >
              <Icon name="settings" />
              Settings
            </Link>
          </li>
          {future.map((item) => (
            <li key={item.label}>
              <span className="sidebar-link soon-item" aria-disabled="true">
                <Icon name={item.icon} />
                <span>{item.label}</span>
                <small>Soon</small>
              </span>
            </li>
          ))}
        </ul>
      </nav>
      <div className="sidebar-status">
        <strong>
          <span className="dot text-lime" />
          Stripe test mode
        </strong>
        <p>
          Human approval when needed.
          <br />
          Every decision recorded.
        </p>
      </div>
    </aside>
  );
}
