import Link from 'next/link';
import { Brand } from './brand';
import { Icon, type IconName } from './icons';

const future: { label: string; icon: IconName }[] = [
  { label: 'Inbox', icon: 'inbox' },
  { label: 'Approvals', icon: 'approvals' },
  { label: 'Refunds', icon: 'refunds' },
  { label: 'Agent runs', icon: 'activity' },
  { label: 'Tests', icon: 'tests' },
  { label: 'Settings', icon: 'settings' },
];
export function Sidebar() {
  return (
    <aside className="dashboard-sidebar">
      <Brand linked={false} markOnDark />
      <nav aria-label="Dashboard">
        <ul>
          <li>
            <Link
              href="/dashboard"
              className="sidebar-link active"
              aria-current="page"
            >
              <Icon name="overview" />
              Overview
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
