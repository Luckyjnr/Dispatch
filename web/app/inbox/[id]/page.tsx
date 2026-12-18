import { replyStatusChange } from '../../../lib/case-history';
import { signInPath } from '../../../../shared/sign-in-return';
import Link from 'next/link';
import { EmailDelivery, EmailList } from '../../../components/email-delivery';
import { TraceStep } from '../../../components/trace-steps';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { Sidebar } from '../../../components/sidebar';
import { AccountMenu } from '../../../components/account-menu';
import { RefundCard } from '../../../components/refund-card';
import { ComplaintFacts } from '../../../components/complaint-facts';
import { LocalTime } from '../../../components/local-time';
import { statusInfo } from '../../../lib/status';
import { cache } from 'react';
import { apiGet, currentUser } from '../../../lib/api';
import { complaintDetailSchema, summarySchema } from '../../../lib/contracts';
import { money } from '../../../lib/format';
const loadComplaint = cache(async (id: string) => {
  const user = await currentUser();
  if (!user) redirect(signInPath(`/inbox/${id}`));
  if (!z.uuid().safeParse(id).success) notFound();
  return apiGet(`/api/complaints/${id}`, complaintDetailSchema, `/inbox/${id}`);
});
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const data = await loadComplaint(id);
  return { title: data.customer.name ?? 'Customer' };
}
export default async function ComplaintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await currentUser();
  if (!user) redirect(signInPath(`/inbox/${id}`));
  if (!z.uuid().safeParse(id).success) notFound();
  const [data, summary] = await Promise.all([
    loadComplaint(id),
    apiGet('/api/dashboard/summary', summarySchema),
  ]);
  const { complaint, customer, order, refund, latestRun, steps, history } =
    data;
  const replyEmail = data.emails.find((email) => email.isLatestReply);
  const replyChange = replyStatusChange(replyEmail, history);
  const lastStep = Math.max(0, ...steps.map((step) => step.n));
  const status = statusInfo(refund?.status ?? latestRun?.outcome);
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
              {customer.email ? `${customer.email} · ` : ''}
              <LocalTime value={complaint.createdAt} />
            </p>
            <span className={`inbox-status status-${status.colour}`}>
              <i />
              {status.label}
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
                <ComplaintFacts facts={latestRun.facts} />
              ) : (
                <p>No extracted facts are available.</p>
              )}
            </section>
            <section className="panel detail-card">
              <h2>What happened</h2>
              {steps.length || history.length ? (
                <ol className="trace-list">
                  {steps.map((step) => (
                    <TraceStep key={step.n} step={step} />
                  ))}
                  {history.map((event, index) => (
                    <TraceStep
                      key={`${event.by}:${event.at}:${String(index)}`}
                      step={{ n: lastStep + index + 1, ...event }}
                    />
                  ))}
                </ol>
              ) : (
                <p>No steps have been recorded yet.</p>
              )}
            </section>
            <section className="panel detail-card">
              <h2>Reply to the customer</h2>
              <p className="plain-copy">
                {latestRun?.reply ?? 'No reply has been recorded yet.'}
              </p>
              {replyChange && (
                <p className="muted">
                  {replyChange.label} at <LocalTime value={replyChange.at} />,
                  before the refund was {replyChange.change}.
                </p>
              )}
              {latestRun && (
                <EmailDelivery
                  email={replyEmail}
                  showAddress={user.role === 'admin'}
                />
              )}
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
                      <dt>Reserved for this refund</dt>
                      <dd>{money(order.reserved)}</dd>
                    </div>
                    <div>
                      <dt>Left after this refund</dt>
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
            <RefundCard refund={refund} role={user.role} />
            <EmailList
              emails={data.emails}
              showAddress={user.role === 'admin'}
            />
            <section className="panel detail-card">
              <h2>Slack</h2>
              {data.slack.notification?.status === 'sent' &&
              data.slack.notification.sentAt ? (
                <p>
                  Posted to Slack at{' '}
                  <LocalTime value={data.slack.notification.sentAt} />
                </p>
              ) : !data.slack.configured ? (
                <p>Slack not set up</p>
              ) : data.slack.notification?.status === 'failed' ? (
                <p>
                  Couldn&apos;t post to Slack. The retry limit has been reached.
                </p>
              ) : data.slack.notification?.status === 'skipped' ? (
                <p>Not posted. Requeue this notification to send it.</p>
              ) : data.slack.notification ? (
                <p>Waiting to post</p>
              ) : (
                <p>No Slack notification</p>
              )}
            </section>
            <section className="panel detail-card">
              <h2>Agent run</h2>
              {latestRun ? (
                <dl className="run-details">
                  <dt>Model</dt>
                  <dd className="mono">
                    {latestRun.model ?? 'Unknown'} ·{' '}
                    {(
                      latestRun.inputTokens + latestRun.outputTokens
                    ).toLocaleString('en-US')}{' '}
                    tokens · ${(latestRun.costMicroUsd / 1_000_000).toFixed(4)}
                  </dd>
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
