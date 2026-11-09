'use client';
import { plainRefundReason } from '../../shared/problem-labels';
import { useState } from 'react';
import Link from 'next/link';
import type { Approval, User } from '../lib/contracts';
import { initials, money } from '../lib/format';
import { RefundActions } from './refund-actions';
export function ApprovalPanel({
  approvals,
  role,
}: {
  approvals: Approval[];
  role: User['role'];
}) {
  const [retained, setRetained] = useState<Record<string, Approval>>({});
  const rows = [
    ...approvals,
    ...Object.values(retained).filter(
      (row) => !approvals.some((item) => item.id === row.id),
    ),
  ];
  return (
    <section
      className="panel approvals-panel"
      aria-labelledby="approvals-title"
    >
      <header className="panel-heading">
        <h2 id="approvals-title">Needs your approval</h2>
        <span>Human review required</span>
      </header>
      {rows.length === 0 && (
        <p className="empty-state">
          Nothing needs you right now. You&apos;re all caught up.
        </p>
      )}
      <div className="approval-rows">
        {rows.map((row) => (
          <article className="approval-row" key={row.id}>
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
              <p>{plainRefundReason(row.reason)}</p>
              {row.complaintText && (
                <details className="complaint-disclosure">
                  <summary>Read complaint</summary>
                  <p>{row.complaintText}</p>
                </details>
              )}
            </div>
            <strong className="approval-amount">{money(row.amount)}</strong>
            <RefundActions
              id={row.id}
              role={role}
              waiting
              onInteract={() => {
                setRetained((current) => ({ ...current, [row.id]: row }));
              }}
            />
          </article>
        ))}
      </div>
    </section>
  );
}
