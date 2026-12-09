import { plainRefundReason } from '../../shared/problem-labels';
import { money } from '../lib/format';
import { statusInfo } from '../lib/status';
import type { User } from '../lib/contracts';
import { LocalTime } from './local-time';
import { RefundActions } from './refund-actions';
export function RefundCard({
  refund,
  role,
}: {
  refund: {
    id: string;
    amount: number;
    status: string;
    reason: string;
    approvedBy: string | null;
    approvedAt: string | null;
    rejectedBy: string | null;
    rejectedAt: string | null;
  } | null;
  role: User['role'];
}) {
  const status = statusInfo(refund?.status);
  return (
    <section className="panel detail-card">
      <h2>Refund</h2>
      {refund ? (
        <>
          <strong className="refund-value mono">{money(refund.amount)}</strong>
          <p className={`status-label status-${status.colour}`}>
            {status.label}
          </p>
          <p className="plain-copy">{plainRefundReason(refund.reason)}</p>
          {refund.approvedBy && (
            <p>
              Approved by {refund.approvedBy}
              {refund.approvedAt && (
                <>
                  {' '}
                  · <LocalTime value={refund.approvedAt} />
                </>
              )}
            </p>
          )}
          {refund.rejectedBy && (
            <p>
              Rejected by {refund.rejectedBy}
              {refund.rejectedAt && (
                <>
                  {' '}
                  · <LocalTime value={refund.rejectedAt} />
                </>
              )}
            </p>
          )}
          <RefundActions
            id={refund.id}
            role={role}
            waiting={refund.status === 'pending_approval'}
          />
        </>
      ) : (
        <p>No refund was requested.</p>
      )}
    </section>
  );
}
