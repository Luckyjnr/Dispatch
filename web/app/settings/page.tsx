import { demoReadOnlyNote } from '../../content/demo';
import { redirect } from 'next/navigation';
import { apiGet, currentUser } from '../../lib/api';
import { settingsSchema, summarySchema } from '../../lib/contracts';
import { Sidebar } from '../../components/sidebar';
import { AccountMenu } from '../../components/account-menu';
import { ApprovalLimitForm } from '../../components/approval-limit-form';
import { LocalTime } from '../../components/local-time';
import { money } from '../../lib/format';

export const metadata = { title: 'Settings' };
export const dynamic = 'force-dynamic';
export default async function SettingsPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/settings');
  const [settings, summary] = await Promise.all([
    apiGet('/api/settings', settingsSchema, '/settings'),
    apiGet('/api/dashboard/summary', summarySchema, '/settings'),
  ]);
  return (
    <div className="dashboard-shell">
      <Sidebar active="settings" waiting={summary.waiting.count} />
      <main id="main" className="dashboard-main">
        <header className="dashboard-header">
          <div>
            <h1>Settings</h1>
            <p>Keep the approval rules clear for your team.</p>
          </div>
          <AccountMenu user={user} />
        </header>
        <div className="settings-content">
          <section className="panel detail-card">
            <h2>Approval limit</h2>
            <p className="refund-value mono">
              {money(settings.approvalThresholdCents)}
            </p>
            <p>Refunds above this amount wait for a person.</p>
            <p className="muted">
              Existing refunds keep the decision made when they were requested.
            </p>
            {user.role === 'admin' ? (
              <ApprovalLimitForm cents={settings.approvalThresholdCents} />
            ) : (
              <p>{demoReadOnlyNote} Only admins can change this.</p>
            )}
            <p className="muted">
              {settings.updatedBy === 'system'
                ? 'Initial default'
                : `Last changed by ${settings.updatedBy}`}{' '}
              · <LocalTime value={settings.updatedAt} />
            </p>
          </section>
          <section className="panel detail-card">
            <h2>Change history</h2>
            {settings.changes.length === 0 ? (
              <p>No changes have been made yet.</p>
            ) : (
              <ol className="settings-history">
                {settings.changes.map((change) => (
                  <li key={change.id}>
                    <p>
                      <span className="mono">{money(change.oldCents)}</span> to{' '}
                      <span className="mono">{money(change.newCents)}</span>
                    </p>
                    <p>
                      {change.user} · <LocalTime value={change.createdAt} />
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
