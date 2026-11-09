'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson } from '../lib/client-api';
import { refundResultSchema, type Approval, type User } from '../lib/contracts';
import { initials, money } from '../lib/format';

type Decision = {
  row: Approval;
  message: string;
  done: boolean;
  confirmed?: boolean;
};
export function ApprovalPanel({
  approvals,
  role,
  hideWhenEmpty = false,
}: {
  approvals: Approval[];
  role: User['role'];
  hideWhenEmpty?: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<{
    id: string;
    action: 'approve' | 'reject';
  } | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const viewer = role === 'viewer';
  // Retain confirmed results after refresh removes them from the pending list.
  const rows = [
    ...approvals,
    ...Object.values(decisions)
      .filter((item) => !approvals.some((row) => row.id === item.row.id))
      .map((item) => item.row),
  ];
  async function decide(row: Approval, action: 'approve' | 'reject') {
    if (viewer || pending) return;
    setPending({ id: row.id, action });
    let decision: Decision;
    try {
      const result = await postJson(`/api/refunds/${row.id}/${action}`);
      if (!result.ok) {
        if (result.status === 401) router.replace('/login');
        decision = {
          row,
          message: result.message,
          done: result.status === 409,
        };
      } else {
        const parsed = refundResultSchema.safeParse(result.data);
        const messages = {
          succeeded: 'Approved, paid once',
          processing: 'Payment in progress',
          rejected: 'Rejected, amount released',
          failed: 'Payment failed, amount released',
          approved: 'Approved, awaiting payment',
          requested: 'Refund requested',
          pending_approval: 'Still waiting for approval',
        };
        decision = {
          row,
          message: parsed.success
            ? messages[parsed.data.status]
            : 'The result could not be confirmed. Refresh to check its status.',
          done: parsed.success && parsed.data.status !== 'pending_approval',
          confirmed: parsed.success && parsed.data.status !== 'failed',
        };
      }
    } catch {
      decision = {
        row,
        message:
          'The connection was interrupted. Refresh to check the refund before trying again.',
        done: true,
      };
    }
    setDecisions((current) => ({ ...current, [row.id]: decision }));
    setPending(null);
    router.refresh();
  }
  if (hideWhenEmpty && rows.length === 0) return null;
  return (
    <section
      className="panel approvals-panel up delay-3"
      aria-labelledby="approvals-title"
    >
      <header className="panel-heading">
        <h2 id="approvals-title">Needs your approval</h2>
        <span>Human review required</span>
      </header>
      {viewer && (
        <p className="viewer-note" id="viewer-note">
          Demo accounts can&apos;t approve refunds
        </p>
      )}
      {rows.length === 0 && (
        <p className="empty-state">
          Nothing needs you right now. You&apos;re all caught up.
        </p>
      )}
      <div className="approval-rows">
        {rows.map((row) => {
          const result = decisions[row.id];
          const done = result?.done === true;
          return (
            <article
              className={`approval-row${result?.confirmed ? ' flash' : ''}`}
              key={row.id}
            >
              <span className="avatar customer-avatar" aria-hidden="true">
                {initials(row.customerName ?? 'Customer')}
              </span>
              <div className="approval-info">
                <h3>
                  {row.complaintId ? (
                    <Link href={`/inbox/${row.complaintId}`}>
                      {row.customerName ?? 'Customer'}
                    </Link>
                  ) : (
                    (row.customerName ?? 'Customer')
                  )}{' '}
                  <span>· {row.orderNumber}</span>
                </h3>
                <p>{row.reason}</p>
                {row.complaintText && (
                  <details className="complaint-disclosure">
                    <summary>Read complaint</summary>
                    <p>{row.complaintText}</p>
                  </details>
                )}
              </div>
              <strong className="approval-amount">{money(row.amount)}</strong>
              {!done && (
                <div className="approval-actions">
                  <button
                    className="button outline"
                    type="button"
                    disabled={viewer || pending !== null}
                    aria-describedby={viewer ? 'viewer-note' : undefined}
                    aria-label={`Reject ${money(row.amount)} for ${row.orderNumber}`}
                    onClick={() => {
                      void decide(row, 'reject');
                    }}
                  >
                    {pending?.id === row.id && pending.action === 'reject'
                      ? 'Rejecting…'
                      : 'Reject'}
                  </button>
                  <button
                    className="button dark"
                    type="button"
                    disabled={viewer || pending !== null}
                    aria-describedby={viewer ? 'viewer-note' : undefined}
                    aria-label={`Approve ${money(row.amount)} for ${row.orderNumber}`}
                    onClick={() => {
                      void decide(row, 'approve');
                    }}
                  >
                    {pending?.id === row.id && pending.action === 'approve'
                      ? 'Approving…'
                      : 'Approve'}
                  </button>
                </div>
              )}
              <p
                className={`approval-result${result?.confirmed ? ' confirmed' : ''}`}
                role="status"
                aria-live="polite"
              >
                {result?.message ?? ''}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
