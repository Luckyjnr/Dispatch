import Link from 'next/link';
import { TraceStep } from '../../../components/trace-steps';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { Sidebar } from '../../../components/sidebar';
import { AccountMenu } from '../../../components/account-menu';
import { ApprovalPanel } from '../../../components/approval-panel';
import { apiGet, currentUser } from '../../../lib/api';
import { complaintDetailSchema, summarySchema } from '../../../lib/contracts';
import { money } from '../../../lib/format';
function plain(value: unknown): string {
  if (value === null || value === undefined) return 'Not stated';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return typeof value === 'string'
    ? value.replaceAll('_', ' ')
    : JSON.stringify(value);
}
export default async function ComplaintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect('/login');
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [data, summary] = await Promise.all([
    apiGet(`/api/complaints/${id}`, complaintDetailSchema),
    apiGet('/api/dashboard/summary', summarySchema),
  ]);
  const { complaint, customer, order, refund, latestRun, steps } = data;
  const status =
    refund?.status.replaceAll('_', ' ') ??
    latestRun?.outcome?.replaceAll('_', ' ') ??
    'Not handled yet';
  return (
    <div className="dashboard-shell">
      <Sidebar active="inbox" waiting={summary.waiting.count} />
      <main id="main" className="dashboard-main inbox-main">
        <Link className="back-link" href="/inbox">
          ← Back to inbox
        </Link>
        <header className="dashboard-header">
          <div>
            <p className="eyebrow mono">
              {order?.number ?? complaint.orderNumber ?? 'No order number'}
            </p>
            <h1>{customer.name ?? 'Customer'}</h1>
            <p>
              {customer.email} ·{' '}
              <time dateTime={complaint.createdAt}>
                {new Date(complaint.createdAt).toLocaleString('en-GB', {
                  timeZone: 'UTC',
                })}{' '}
                UTC
              </time>
            </p>
            <span
              className={`inbox-status ${refund?.status === 'pending_approval' ? 'waiting' : ''}`}
            >
              <i />
              {status}
            </span>
          </div>
          <AccountMenu user={user} />
        </header>
        <div className="complaint-columns">
          <div className="complaint-primary">
            <section className="panel detail-card">
              <h2>What the customer wrote</h2>
              <p className="plain-copy">{complaint.body}</p>
            </section>
            <section className="panel detail-card">
              <h2>What the agent understood</h2>
              {latestRun?.facts ? (
                <dl className="facts-grid">
                  {Object.entries(latestRun.facts).map(([key, value]) => (
                    <div
                      key={key}
                      className={key === 'summary' ? 'fact-summary' : undefined}
                    >
                      <dt>{key.replace(/([A-Z])/g, ' $1')}</dt>
                      <dd>
                        {key === 'amountRequestedCents' &&
                        typeof value === 'number'
                          ? money(value)
                          : plain(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>No extracted facts are available.</p>
              )}
            </section>
            <section className="panel detail-card">
              <h2>What happened</h2>
              {steps.length ? (
                <ol className="trace-list">
                  {steps.map((step) => (
                    <TraceStep key={step.n} step={step} />
                  ))}
                </ol>
              ) : (
                <p>No steps have been recorded yet.</p>
              )}
            </section>
            <section className="panel detail-card">
              <h2>Reply sent to the customer</h2>
              <p className="plain-copy">
                {latestRun?.reply ?? 'No reply has been recorded yet.'}
              </p>
            </section>
          </div>
          <aside className="complaint-secondary">
            <section className="panel detail-card">
              <h2>Order</h2>
              {order ? (
                <>
                  <p className="mono">{order.number}</p>
                  <dl className="money-list">
                    <div>
                      <dt>Paid</dt>
                      <dd>{money(order.paid)}</dd>
                    </div>
                    <div>
                      <dt>Refunded before</dt>
                      <dd>{money(order.refundedBefore)}</dd>
                    </div>
                    <div>
                      <dt>Left</dt>
                      <dd>{money(order.left)}</dd>
                    </div>
                  </dl>
                  <p className="muted">
                    Reserved refunds are deducted from the amount left.
                  </p>
                </>
              ) : (
                <p>No matching order was found for this customer.</p>
              )}
            </section>
            <section className="panel detail-card">
              <h2>Refund</h2>
              {refund ? (
                <>
                  <strong className="refund-value mono">
                    {money(refund.amount)}
                  </strong>
                  <p>{refund.status.replaceAll('_', ' ')}</p>
                  <p className="plain-copy">{refund.reason}</p>
                  {refund.approvedBy && (
                    <p>
                      Approved by {refund.approvedBy}
                      {refund.approvedAt
                        ? ` on ${new Date(refund.approvedAt).toLocaleString('en-GB', { timeZone: 'UTC' })} UTC`
                        : ''}
                    </p>
                  )}
                </>
              ) : (
                <p>No refund was requested.</p>
              )}
            </section>
            {refund && (
              <ApprovalPanel
                role={user.role}
                hideWhenEmpty
                approvals={
                  refund.status === 'pending_approval'
                    ? [
                        {
                          id: refund.id,
                          complaintId: id,
                          customerName: customer.name,
                          orderNumber:
                            order?.number ?? complaint.orderNumber ?? 'Order',
                          amount: refund.amount,
                          complaintText: null,
                          reason: refund.reason,
                        },
                      ]
                    : []
                }
              />
            )}
            <section className="panel detail-card">
              <h2>Agent run</h2>
              {latestRun ? (
                <dl className="run-details">
                  <dt>Model</dt>
                  <dd className="mono">{latestRun.model ?? 'Unknown'}</dd>
                  <dt>Tokens</dt>
                  <dd>
                    {latestRun.inputTokens} input · {latestRun.outputTokens}{' '}
                    output
                  </dd>
                  <dt>Time</dt>
                  <dd>{(latestRun.latencyMs / 1000).toFixed(2)} seconds</dd>
                  <dt>Run ID</dt>
                  <dd className="mono">{latestRun.id}</dd>
                </dl>
              ) : (
                <p>No agent run yet.</p>
              )}
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
