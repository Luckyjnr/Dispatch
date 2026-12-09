'use client';
import { useState, type SyntheticEvent } from 'react';
import { useRouter } from 'next/navigation';
import { approvalLimitCents } from '../../shared/approval-limit';
import { money } from '../lib/format';
import { putJson } from '../lib/client-api';
import { settingsSchema } from '../lib/contracts';

export function ApprovalLimitForm({ cents }: { cents: number }) {
  const router = useRouter();
  const [dollars, setDollars] = useState((cents / 100).toFixed(2));
  const [confirmedCents, setConfirmedCents] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  function review(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = approvalLimitCents(dollars);
    setMessage('');
    if (value === null) {
      setMessage(
        'Enter an amount from $50.00 to $5,000.00, with at most two decimal places.',
      );
      return;
    }
    if (value === cents) {
      setMessage('This is already the current limit.');
      return;
    }
    setConfirmedCents(value);
  }
  async function save() {
    if (pending || confirmedCents === null) return;
    setPending(true);
    setMessage('');
    try {
      const response = await putJson('/api/settings/approval-limit', {
        cents: confirmedCents,
      });
      if (!response.ok) {
        setMessage(response.message);
        if (response.status === 401) router.replace('/login?next=/settings');
        return;
      }
      if (!settingsSchema.safeParse(response.data).success) {
        setMessage(
          'The saved limit could not be confirmed. Refresh before trying again.',
        );
        return;
      }
      setConfirmedCents(null);
      setMessage('Approval limit saved. Existing refunds keep their status.');
      router.refresh();
    } catch {
      setMessage(
        'The connection was interrupted. Refresh to check the limit before trying again.',
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <form onSubmit={review} className="approval-limit-form" aria-busy={pending}>
      <div className="form-field">
        <label htmlFor="approval-limit">Approval limit in dollars</label>
        <input
          id="approval-limit"
          name="dollars"
          type="number"
          inputMode="decimal"
          min="50"
          max="5000"
          step="0.01"
          required
          value={dollars}
          onChange={(event) => {
            setDollars(event.target.value);
            setConfirmedCents(null);
            setMessage('');
          }}
          disabled={pending}
          aria-describedby="approval-limit-help"
        />
        <p id="approval-limit-help" className="muted">
          From $50.00 to $5,000.00. Changes apply only to new refund requests.
        </p>
      </div>
      {confirmedCents === null ? (
        <button type="submit" className="button dark">
          Review change
        </button>
      ) : (
        <div
          className="approval-limit-confirm"
          role="group"
          aria-label="Confirm approval limit change"
        >
          <p>
            Change from {money(cents)} to {money(confirmedCents)}?
          </p>
          <div className="approval-actions">
            <button
              type="button"
              className="button outline"
              disabled={pending}
              onClick={() => {
                setConfirmedCents(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="button dark"
              disabled={pending}
              onClick={() => {
                void save();
              }}
            >
              {pending ? 'Saving…' : 'Confirm change'}
            </button>
          </div>
        </div>
      )}
      <p role="status" aria-live="polite" className="approval-limit-message">
        {message}
      </p>
    </form>
  );
}
