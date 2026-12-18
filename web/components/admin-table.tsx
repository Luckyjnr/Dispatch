import type { ReactNode } from 'react';
import Link from 'next/link';
import { statusInfo } from '../../shared/status';
export function StatusPill({ value }: { value: string | null }) {
  const status = statusInfo(value);
  return (
    <span className={`inbox-status status-${status.colour}`}>
      <i />
      {status.label}
    </span>
  );
}
export function DataTable({
  label,
  headers,
  children,
}: {
  label: string;
  headers: string[];
  children: ReactNode;
}) {
  return (
    <div
      className="panel admin-table-wrap"
      role="region"
      aria-label={`${label}. Scroll horizontally for all columns.`}
      tabIndex={0}
    >
      <table className="admin-table">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr>
            {headers.map((header) => (
              <th scope="col" key={header}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export function Pagination({
  path,
  params,
  page,
  pages,
  total,
}: {
  path: string;
  params: URLSearchParams;
  page: number;
  pages: number;
  total: number;
}) {
  const href = (value: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(value));
    return `${path}?${next}`;
  };
  return (
    <nav className="admin-pagination" aria-label="Pagination">
      <p>
        {total} {total === 1 ? 'result' : 'results'} · Page {page} of{' '}
        {Math.max(1, pages)}
      </p>
      <div>
        {page > 1 && (
          <Link className="button outline" href={href(page - 1)}>
            Previous
          </Link>
        )}
        {page < pages && (
          <Link className="button outline" href={href(page + 1)}>
            Next
          </Link>
        )}
      </div>
    </nav>
  );
}
export function BudgetMeter({
  spentMicroUsd,
  limitCents,
}: {
  spentMicroUsd: number;
  limitCents: number;
}) {
  const limit = limitCents * 10000;
  return (
    <section className="panel detail-card admin-budget">
      <div>
        <h2>Daily model budget</h2>
        <p className="mono">
          ${(spentMicroUsd / 1000000).toFixed(4)} of $
          {(limitCents / 100).toFixed(2)}
        </p>
        <p className="muted">
          Recorded spend since midnight, West Africa Time.
        </p>
      </div>
      <meter
        min={0}
        max={Math.max(1, limit)}
        value={Math.min(spentMicroUsd, limit)}
        aria-label="Today's model spend against daily budget"
        aria-valuetext={`$${(spentMicroUsd / 1000000).toFixed(4)} spent of $${(limitCents / 100).toFixed(2)} daily budget`}
      />
      <span>{limit ? Math.round((spentMicroUsd / limit) * 100) : 0}% used</span>
    </section>
  );
}
