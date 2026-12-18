import Link from 'next/link';
import {
  refundFilters,
  refundListQuery,
  refundListSchema,
} from '../../../shared/admin-pages';
import { statusInfo } from '../../../shared/status';
import { AdminShell } from '../../components/admin-shell';
import { AdminFilters, FilterTabs } from '../../components/admin-filters';
import {
  DataTable,
  Pagination,
  StatusPill,
} from '../../components/admin-table';
import { LocalTime } from '../../components/local-time';
import { adminPageContext, currencyAmount, listParams } from '../../lib/admin';
import { apiGet } from '../../lib/api';
export const metadata = { title: 'Refunds' };
export default async function RefundsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await adminPageContext('/refunds');
  const params = listParams(await searchParams, refundListQuery);
  if (!params)
    return (
      <AdminShell
        {...context}
        active="refunds"
        title="Refunds"
        subtitle="Every refund, from request to payment"
      >
        <p className="empty-state">
          Check the filters: use valid dates and a start date before the end
          date. <Link href="/refunds">Clear filters</Link>
        </p>
      </AdminShell>
    );
  const data = await apiGet(
    `/api/refunds?${params}`,
    refundListSchema,
    '/refunds',
  );
  const totals = (rows: typeof data.summary.waiting) =>
    rows.length
      ? rows
          .map(
            (row) =>
              `${currencyAmount(row.cents, row.currency)} (${String(row.count)})`,
          )
          .join(' · ')
      : 'None';
  return (
    <AdminShell
      {...context}
      active="refunds"
      title="Refunds"
      subtitle="Every refund, from request to payment"
    >
      <div className="admin-metrics">
        <section className="panel detail-card">
          <h2>Paid this month</h2>
          <p className="admin-total">{totals(data.summary.paidThisMonth)}</p>
          <p className="muted">
            Successful payments recorded this calendar month (UTC).
          </p>
        </section>
        <section className="panel detail-card">
          <h2>Waiting for approval</h2>
          <p className="admin-total">{totals(data.summary.waiting)}</p>
        </section>
        <section className="panel detail-card">
          <h2>Failed payments</h2>
          <p className="admin-total">{data.summary.failed}</p>
        </section>
      </div>
      <AdminFilters path="/refunds" params={params} />
      <FilterTabs
        path="/refunds"
        params={params}
        name="status"
        items={refundFilters.map((value) => ({
          value,
          label: value === 'all' ? 'All' : statusInfo(value).label,
          count: data.counts[value] ?? 0,
        }))}
      />
      {data.items.length ? (
        <DataTable
          label="Refunds"
          headers={[
            'Order',
            'Customer',
            'Amount',
            'Status',
            'Created',
            'Approved by',
            'Paid',
            'Case',
          ]}
        >
          {data.items.map((item) => (
            <tr key={item.id}>
              <th scope="row" className="mono">
                {item.orderNumber}
              </th>
              <td>{item.customerName}</td>
              <td className="mono">
                {currencyAmount(item.amountCents, item.currency)}
              </td>
              <td>
                <StatusPill value={item.status} />
              </td>
              <td>
                <LocalTime value={item.createdAt} />
              </td>
              <td>{item.approvedBy ?? '—'}</td>
              <td>
                {item.paidAt ? (
                  <LocalTime value={item.paidAt} />
                ) : item.status === 'succeeded' ? (
                  'Not recorded'
                ) : (
                  'Not paid'
                )}
              </td>
              <td>
                {item.complaintId ? (
                  <Link
                    href={`/inbox/${item.complaintId}`}
                    aria-label={`Open case for ${item.orderNumber}`}
                  >
                    Open case
                  </Link>
                ) : (
                  'No linked case'
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <section className="panel empty-state">
          No refunds match these filters. Try a different status or date range.
        </section>
      )}
      <Pagination path="/refunds" params={params} {...data} />
    </AdminShell>
  );
}
