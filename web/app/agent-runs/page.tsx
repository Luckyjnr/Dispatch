import Link from 'next/link';
import {
  runListQuery,
  runListSchema,
  runOutcomes,
} from '../../../shared/admin-pages';
import { statusInfo } from '../../../shared/status';
import { AdminShell } from '../../components/admin-shell';
import { AdminFilters, FilterTabs } from '../../components/admin-filters';
import {
  BudgetMeter,
  DataTable,
  Pagination,
  StatusPill,
} from '../../components/admin-table';
import { LocalTime } from '../../components/local-time';
import { adminPageContext, listParams } from '../../lib/admin';
import { apiGet } from '../../lib/api';
export const metadata = { title: 'Agent runs' };
export default async function RunsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await adminPageContext('/agent-runs');
  const params = listParams(await searchParams, runListQuery);
  if (!params)
    return (
      <AdminShell
        {...context}
        active="runs"
        title="Agent runs"
        subtitle="Every decision, recorded"
      >
        <p className="empty-state">
          Check the filters and date range.{' '}
          <Link href="/agent-runs">Clear filters</Link>
        </p>
      </AdminShell>
    );
  const data = await apiGet(
    `/api/agent-runs?${params}`,
    runListSchema,
    '/agent-runs',
  );
  return (
    <AdminShell
      {...context}
      active="runs"
      title="Agent runs"
      subtitle="Every decision, recorded"
    >
      <BudgetMeter {...data.budget} />
      <AdminFilters
        path="/agent-runs"
        params={params}
        extra={{
          name: 'flagged',
          label: 'Safety flags',
          options: [
            { value: 'all', label: 'All runs' },
            { value: 'yes', label: 'Flagged runs' },
            { value: 'no', label: 'Unflagged runs' },
          ],
        }}
      />
      <FilterTabs
        path="/agent-runs"
        params={params}
        name="outcome"
        items={runOutcomes.map((value) => ({
          value,
          label: value === 'all' ? 'All' : statusInfo(value).label,
        }))}
      />
      {data.items.length ? (
        <DataTable
          label="Agent runs"
          headers={[
            'Case / order',
            'Time',
            'Model',
            'Outcome',
            'Tokens',
            'Cost',
            'Duration',
            'Safety flags',
          ]}
        >
          {data.items.map((item) => (
            <tr key={item.id}>
              <th scope="row">
                <Link href={`/agent-runs/${item.id}`}>
                  {item.customerName}
                  <span className="admin-cell-sub mono">
                    {item.orderNumber ?? 'No order number'}
                  </span>
                  <span className="sr-only"> · Open agent run</span>
                </Link>
                <Link
                  className="admin-cell-sub"
                  href={`/inbox/${item.complaintId}`}
                >
                  Open case
                </Link>
              </th>
              <td>
                <LocalTime value={item.createdAt} />
              </td>
              <td className="mono admin-model">{item.model ?? 'Unknown'}</td>
              <td>
                <StatusPill value={item.outcome} />
              </td>
              <td className="mono">
                {(item.inputTokens + item.outputTokens).toLocaleString('en-US')}
              </td>
              <td className="mono">
                ${(item.costMicroUsd / 1000000).toFixed(4)}
              </td>
              <td>{(item.latencyMs / 1000).toFixed(2)}s</td>
              <td>
                {item.guardrail
                  ? 'Guardrail stopped run'
                  : item.suspicious
                    ? 'Suspicious message'
                    : 'None'}
              </td>
            </tr>
          ))}
        </DataTable>
      ) : (
        <section className="panel empty-state">
          No agent runs match these filters. Runs appear after a complaint is
          handled.
        </section>
      )}
      <Pagination path="/agent-runs" params={params} {...data} />
    </AdminShell>
  );
}
