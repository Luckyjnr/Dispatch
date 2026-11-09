import { redirect } from 'next/navigation';
import { Sidebar } from '../../components/sidebar';
import { AccountMenu } from '../../components/account-menu';
import { InboxList } from '../../components/inbox-list';
import { apiGet, currentUser } from '../../lib/api';
import { inboxSchema, inboxStatuses, summarySchema } from '../../lib/contracts';
export const metadata = { title: 'Inbox' };
export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await currentUser();
  if (!user) redirect('/login');
  const params = await searchParams;
  const status =
    typeof params.status === 'string' &&
    inboxStatuses.some((s) => s === params.status)
      ? params.status
      : 'all';
  const q = typeof params.q === 'string' ? params.q.slice(0, 200) : '';
  const [data, summary] = await Promise.all([
    apiGet(
      `/api/complaints?${new URLSearchParams({ status, q })}`,
      inboxSchema,
    ),
    apiGet('/api/dashboard/summary', summarySchema),
  ]);
  return (
    <div className="dashboard-shell">
      <Sidebar
        active={status === 'waiting' ? 'approvals' : 'inbox'}
        waiting={summary.waiting.count}
      />
      <main id="main" className="dashboard-main inbox-main">
        <header className="dashboard-header">
          <div>
            <p className="eyebrow">Every message, every decision</p>
            <h1>Inbox</h1>
          </div>
          <AccountMenu user={user} />
        </header>
        <InboxList
          key={`${status}:${q}`}
          initial={data}
          status={status}
          query={q}
        />
      </main>
    </div>
  );
}
