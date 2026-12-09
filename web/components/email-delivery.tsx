import type { CustomerEmail } from '../lib/contracts';
import { emailDeliveryState } from '../lib/email';
import { LocalTime } from './local-time';
const kinds = {
  approval_needed: 'Approval requested',
  agent_reply: 'Reply to customer',
  refund_paid: 'Refund paid',
  refund_rejected: 'Refund rejected',
  refund_failed: 'Refund payment failed',
};
export function EmailDelivery({ email }: { email?: CustomerEmail }) {
  const state = emailDeliveryState(email);
  if (!email)
    return (
      <p className="email-delivery">No email has been queued for this reply.</p>
    );
  if (state === 'sent' && email.sentAt)
    return (
      <p className="email-delivery">
        Emailed to {email.toEmail} at <LocalTime value={email.sentAt} />
      </p>
    );
  if (state === 'failed')
    return (
      <p className="email-delivery">
        Couldn&apos;t send. The retry limit has been reached.
      </p>
    );
  return (
    <p className="email-delivery">
      {state === 'retrying' ? "Couldn't send (will retry)" : 'Waiting to send'}
    </p>
  );
}
export function EmailList({ emails }: { emails: CustomerEmail[] }) {
  return (
    <section className="panel detail-card">
      <h2>Emails</h2>
      {emails.length === 0 ? (
        <p>No emails have been queued yet.</p>
      ) : (
        <ul className="email-list">
          {emails.map((email, index) => (
            <li key={`${email.kind}:${email.createdAt}:${String(index)}`}>
              <strong>{kinds[email.kind]}</strong>
              <p>{email.subject}</p>
              <EmailDelivery email={email} />
              <p className="muted">
                Created <LocalTime value={email.createdAt} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
