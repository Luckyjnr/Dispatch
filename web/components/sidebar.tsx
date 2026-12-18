import Link from 'next/link';
import { Brand } from './brand';
import { Icon, type IconName } from './icons';

const pages: {
  label: string;
  icon: IconName;
  href: string;
  active: 'refunds' | 'runs' | 'tests';
}[] = [
  { label: 'Refunds', icon: 'refunds', href: '/refunds', active: 'refunds' },
  {
    label: 'Agent runs',
    icon: 'activity',
    href: '/agent-runs',
    active: 'runs',
  },
  { label: 'Tests', icon: 'tests', href: '/tests', active: 'tests' },
];
export function Sidebar({
  active = 'overview',
  waiting,
}: {
  active?:
    | 'overview'
    | 'inbox'
    | 'approvals'
    | 'settings'
    | 'refunds'
    | 'runs'
    | 'tests';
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
          {pages.map((item) => (
            <li key={item.label}>
              <Link
                href={item.href}
                className={`sidebar-link${active === item.active ? ' active' : ''}`}
                aria-current={active === item.active ? 'page' : undefined}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
              </Link>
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
