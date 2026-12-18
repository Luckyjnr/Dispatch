import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { runDetailSchema } from '../../../../shared/admin-pages';
import { AdminShell } from '../../../components/admin-shell';
import { StatusPill } from '../../../components/admin-table';
import { TraceStep } from '../../../components/trace-steps';
import { LocalTime } from '../../../components/local-time';
import { adminPageContext } from '../../../lib/admin';
import { apiGet } from '../../../lib/api';
export const metadata = { title: 'Agent run' };
export default async function RunPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const context = await adminPageContext(`/agent-runs/${id}`);
  if (!z.uuid().safeParse(id).success) notFound();
  const { run, steps } = await apiGet(
    `/api/agent-runs/${id}`,
    runDetailSchema,
    `/agent-runs/${id}`,
  );
  return (
    <AdminShell
      {...context}
      active="runs"
      title="Agent run"
      subtitle={run.orderNumber ?? 'No order number'}
    >
      <div className="admin-detail-links">
        <Link href="/agent-runs">← All agent runs</Link>
        <Link href={`/inbox/${run.complaintId}`}>
          Open {run.customerName}&apos;s case
        </Link>
      </div>
      <section className="panel detail-card">
        <StatusPill value={run.outcome} />
        <p>
          <LocalTime value={run.createdAt} />
        </p>
        <dl className="admin-run-facts">
          <div>
            <dt>Model</dt>
            <dd>{run.model ?? 'Unknown'}</dd>
          </div>
          <div>
            <dt>Tokens</dt>
            <dd>
              {run.inputTokens} input · {run.outputTokens} output
            </dd>
          </div>
          <div>
            <dt>Recorded cost</dt>
            <dd>${(run.costMicroUsd / 1000000).toFixed(4)}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{(run.latencyMs / 1000).toFixed(2)} seconds</dd>
          </div>
          <div>
            <dt>Safety</dt>
            <dd>
              {run.guardrail
                ? 'Guardrail stopped run'
                : run.suspicious
                  ? 'Suspicious message'
                  : 'No safety flags'}
            </dd>
          </div>
          <div>
            <dt>Reliability</dt>
            <dd>
              {run.retries} retries · {run.repairs} repairs
              {run.usedFallbackReply ? ' · Template reply used' : ''}
              {run.failed ? ' · Model error recorded' : ''}
            </dd>
          </div>
        </dl>
        <p className="muted mono admin-run-id">Run {run.id}</p>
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
          <p>No steps were recorded for this run.</p>
        )}
        {context.user.role === 'viewer' && (
          <p className="muted">
            Sensitive tool details are visible to admins only.
          </p>
        )}
      </section>
      <section className="panel detail-card">
        <h2>Reply to the customer</h2>
        <p className="plain-copy">{run.reply ?? 'No reply was recorded.'}</p>
      </section>
    </AdminShell>
  );
}
