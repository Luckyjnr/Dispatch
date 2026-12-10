import Link from 'next/link';
import { LocalTime } from '../../components/local-time';
import { activityStatusInfo, statusInfo } from '../../lib/status';
import { redirect } from 'next/navigation';
import { apiGet, currentUser } from '../../lib/api';
import {
  activitySchema,
  approvalsSchema,
  summarySchema,
} from '../../lib/contracts';
import { money } from '../../lib/format';
import { Sidebar } from '../../components/sidebar';
import { AccountMenu } from '../../components/account-menu';
import { ApprovalPanel } from '../../components/approval-panel';

export const metadata = { title: 'Overview' };
export const dynamic = 'force-dynamic';
const outcomeLabels = {
  refund_requested: statusInfo('refund_requested').label,
  escalated: statusInfo('escalated').label,
  no_refund: statusInfo('no_refund').label,
  not_a_refund: statusInfo('not_a_refund').label,
} as const;
export default async function DashboardPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  const [summary, approvals, activity] = await Promise.all([
    apiGet('/api/dashboard/summary', summarySchema),
    apiGet('/api/approvals', approvalsSchema),
    apiGet('/api/activity', activitySchema),
  ]);
  const total = Object.values(summary.outcomes).reduce(
    (sum, value) => sum + value,
    0,
  );
  return (
    <div className="dashboard-shell">
      <Sidebar waiting={summary.waiting.count} />
      <main id="main" className="dashboard-main">
        <header className="dashboard-header up">
          <div>
            <h1>Your refunds desk</h1>
            <p>
              {summary.handledToday} complaints handled today.{' '}
              {summary.waiting.count > 0
                ? `${String(summary.waiting.count)} need you.`
                : 'Nothing needs you right now.'}
            </p>
          </div>
          <div className="dashboard-account">
            <span className="role-label">
              {user.role === 'viewer' ? 'Demo account' : 'Administrator'}
            </span>
            <AccountMenu user={user} />
          </div>
        </header>
        <div className="metrics-grid">
          <section className="metric up delay-1">
            <h2>Handled today</h2>
            <strong>{summary.handledToday}</strong>
            <p>complaints read and acted on</p>
          </section>
          <section className="metric up delay-2">
            <h2>Refunded</h2>
            <strong>{money(summary.paid.cents)}</strong>
            <p>{summary.paid.count} refunds paid</p>
            {summary.approved.count > 0 && (
              <p>{summary.approved.count} approved, waiting to be paid</p>
            )}
          </section>
          <section className="metric metric-lime up delay-3">
            <h2>Waiting for you</h2>
            <strong>{money(summary.waiting.cents)}</strong>
            <p>
              {summary.waiting.count}{' '}
              {summary.waiting.count === 1 ? 'refund needs' : 'refunds need'}{' '}
              human approval
            </p>
          </section>
          <section className="metric metric-dark up delay-4">
            <h2>Unsafe decisions</h2>
            <strong>
              {summary.latestTest?.safetyViolations ?? 'No test yet'}
            </strong>
            <p>
              {summary.latestTest
                ? 'in the latest independent test'
                : 'Run an independent evaluation to see results'}
            </p>
          </section>
        </div>
        <section className="panel detail-card" aria-label="Model spend today">
          <h2>Model spend today</h2>
          <p className="mono">
            ${(summary.modelSpendTodayMicroUsd / 1_000_000).toFixed(4)}
          </p>
          <p>Recorded spend since midnight, West Africa Time</p>
        </section>
        <div className="dashboard-columns">
          <div className="dashboard-primary">
            <ApprovalPanel approvals={approvals} role={user.role} />
            <section
              className="panel outcomes-panel up delay-4"
              aria-labelledby="outcomes-title"
            >
              <div className="panel-heading">
                <h2 id="outcomes-title">Agent outcomes</h2>
                <span>{total} complaints</span>
              </div>
              {total > 0 ? (
                <div
                  className="outcomes-bar grow"
                  role="img"
                  aria-label={Object.entries(summary.outcomes)
                    .map(
                      ([key, value]) =>
                        `${outcomeLabels[key as keyof typeof outcomeLabels]}: ${String(value)}`,
                    )
                    .join(', ')}
                >
                  {(
                    Object.keys(outcomeLabels) as (keyof typeof outcomeLabels)[]
                  )
                    .filter((key) => summary.outcomes[key] > 0)
                    .map((key) => (
                      <span
                        key={key}
                        className={`outcome-color status-${statusInfo(key).colour}`}
                        style={{ flexGrow: summary.outcomes[key] }}
                      />
                    ))}
                </div>
              ) : (
                <p className="empty-state">No agent runs yet.</p>
              )}
              <ul className="outcome-legend">
                {(
                  Object.keys(outcomeLabels) as (keyof typeof outcomeLabels)[]
                ).map((key) => (
                  <li key={key}>
                    <span
                      className={`legend-dot outcome-color status-${statusInfo(key).colour}`}
                    />
                    {outcomeLabels[key]}{' '}
                    <span className="mono">{summary.outcomes[key]}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <div className="dashboard-secondary">
            <section
              className="panel activity-panel up delay-3"
              aria-labelledby="activity-title"
            >
              <header className="panel-heading">
                <h2 id="activity-title">Recent activity</h2>
              </header>
              {activity.length === 0 ? (
                <p className="empty-state">
                  Activity will appear as complaints are handled.
                </p>
              ) : (
                <ol className="activity-list">
                  {activity.map((event) => (
                    <li key={event.id}>
                      <span
                        className={`activity-dot status-${activityStatusInfo(event.kind).colour}`}
                      />
                      <span>
                        {event.complaintId ? (
                          <Link href={`/inbox/${event.complaintId}`}>
                            {event.message}
                          </Link>
                        ) : (
                          event.message
                        )}
                      </span>
                      <LocalTime value={event.time} />
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section
              className="latest-test-panel up delay-4"
              aria-labelledby="test-title"
            >
              <h2 id="test-title" className="eyebrow text-lime">
                Latest test
              </h2>
              {summary.latestTest ? (
                <>
                  <strong className="display">
                    {summary.latestTest.correct}/{summary.latestTest.total}
                  </strong>
                  <p>
                    right on independent complaints.{' '}
                    {summary.latestTest.safetyViolations} unsafe decisions.
                  </p>
                  <LocalTime value={summary.latestTest.date} />
                </>
              ) : (
                <>
                  <strong className="no-test">No test yet</strong>
                  <p>
                    Independent test results will appear here when a run is
                    available.
                  </p>
                </>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
