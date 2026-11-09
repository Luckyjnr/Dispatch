'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson } from '../lib/client-api';
import { refundResultSchema, type User } from '../lib/contracts';
import { statusInfo } from '../lib/status';
export function RefundActions({
  id,
  role,
  waiting,
  onStatus,
  onInteract,
}: {
  id: string;
  role: User['role'];
  waiting: boolean;
  onInteract?: () => void;
  onStatus?: (status: string) => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<'approve' | 'reject' | null>(null);
  const [result, setResult] = useState('');
  const [resultStatus, setResultStatus] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  async function decide(action: 'approve' | 'reject') {
    if (pending || role !== 'admin' || !waiting || done) return;
    onInteract?.();
    setPending(action);
    try {
      const response = await postJson(`/api/refunds/${id}/${action}`);
      if (!response.ok) {
        if (response.status === 401) router.replace('/login');
        setResult(response.message);
        setDone(response.status === 409);
      } else {
        const parsed = refundResultSchema.safeParse(response.data);
        if (parsed.success) {
          setResult(statusInfo(parsed.data.status).label);
          setResultStatus(parsed.data.status);
          onStatus?.(parsed.data.status);
          setDone(parsed.data.status !== 'pending_approval');
        } else {
          setResult(
            'The result could not be confirmed. Refresh to check its status.',
          );
          setDone(true);
        }
      }
    } catch {
      setResult(
        'The connection was interrupted. Refresh to check the refund before trying again.',
      );
      setDone(true);
    } finally {
      setPending(null);
      router.refresh();
    }
  }
  return (
    <div className="refund-controls">
      {waiting && !done && (
        <>
          {role === 'viewer' && (
            <p className="viewer-note">
              Demo accounts can&apos;t approve refunds
            </p>
          )}
          <div className="approval-actions">
            <button
              className="button outline"
              type="button"
              disabled={role !== 'admin' || pending !== null}
              onClick={() => {
                void decide('reject');
              }}
            >
              {pending === 'reject' ? 'Rejecting…' : 'Reject'}
            </button>
            <button
              className="button dark"
              type="button"
              disabled={role !== 'admin' || pending !== null}
              onClick={() => {
                void decide('approve');
              }}
            >
              {pending === 'approve' ? 'Approving…' : 'Approve'}
            </button>
          </div>
        </>
      )}
      {result && (
        <p
          role="status"
          className={`refund-action-result${resultStatus ? ` status-${statusInfo(resultStatus).colour}` : ''}`}
        >
          {result}
        </p>
      )}
    </div>
  );
}
