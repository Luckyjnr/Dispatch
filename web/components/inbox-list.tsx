'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { inboxSchema, inboxStatuses, type Inbox } from '../lib/contracts';
import { money } from '../lib/format';
export const statusWords = {
  all: 'All',
  waiting: 'Waiting for approval',
  human: 'Needs a person',
  refunded: 'Refund requested',
  already: 'Already refunded',
  other: 'Other',
};
export function InboxList({
  initial,
  status,
  query,
}: {
  initial: Inbox;
  status: string;
  query: string;
}) {
  const router = useRouter();
  const [search, setSearch] = useState(query);
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ status });
      if (search.trim()) params.set('q', search.trim());
      router.replace(`/inbox?${params}`);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [search, query, status, router]);
  async function more() {
    if (!cursor || busy) return;
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ status, q: query, cursor });
      const response = await fetch(`/api/complaints?${params}`);
      if (response.status === 401) {
        router.replace('/login');
        return;
      }
      if (!response.ok) throw new Error('Unable to load');
      const data = inboxSchema.parse(await response.json());
      setItems((current) => [
        ...current,
        ...data.items.filter(
          (item) => !current.some((existing) => existing.id === item.id),
        ),
      ]);
      setCursor(data.nextCursor);
    } catch {
      setError('More complaints could not be loaded. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <label className="inbox-search">
        Search complaints
        <input
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
          placeholder="Customer, email, order or message"
        />
      </label>
      <nav className="inbox-tabs" aria-label="Complaint status">
        {inboxStatuses.map((tab) => (
          <Link
            key={tab}
            href={`/inbox?${new URLSearchParams({ status: tab, ...(query ? { q: query } : {}) })}`}
            aria-current={status === tab ? 'page' : undefined}
          >
            {statusWords[tab]}{' '}
            <span className="mono">{initial.counts[tab]}</span>
          </Link>
        ))}
      </nav>
      <section className="panel inbox-rows" aria-label="Complaints">
        {items.length === 0 && (
          <p className="empty-state">No complaints match these filters.</p>
        )}
        {items.map((item) => (
          <Link className="inbox-row" href={`/inbox/${item.id}`} key={item.id}>
            <div className="inbox-row-heading">
              <strong>{item.customerName ?? 'Customer'}</strong>
              <time dateTime={item.createdAt}>
                {new Date(item.createdAt).toLocaleString('en-GB', {
                  timeZone: 'UTC',
                })}{' '}
                UTC
              </time>
            </div>
            <p className="inbox-preview">{item.preview}</p>
            <div className="inbox-row-meta">
              <span className={`inbox-status ${item.status}`}>
                <i />
                {statusWords[item.status]}
              </span>
              <span className="mono">
                {item.orderNumber ?? 'No order number'}
                {item.amount !== null ? ` · ${money(item.amount)}` : ''}
              </span>
            </div>
          </Link>
        ))}
      </section>
      <p role="status">{error}</p>
      {cursor && (
        <button
          type="button"
          className="button outline load-more"
          disabled={busy}
          onClick={() => {
            void more();
          }}
        >
          {busy ? 'Loading…' : 'Load more'}
        </button>
      )}
    </>
  );
}
