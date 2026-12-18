import type { CustomerEmail } from '../lib/contracts';
import { emailDeliveryState, emailRecipient } from '../lib/email';
import { LocalTime } from './local-time';
const kinds = {
  approval_needed: 'Approval requested',
  agent_reply: 'Reply to customer',
  refund_paid: 'Refund paid',
  refund_rejected: 'Refund rejected',
  refund_failed: 'Refund payment failed',
};
export function EmailDelivery({
  email,
  showAddress = false,
}: {
  email?: CustomerEmail;
  showAddress?: boolean;
}) {
  const state = emailDeliveryState(email);
  if (!email)
    return (
      <p className="email-delivery">No email has been queued for this reply.</p>
    );
  if (state === 'captured')
    return (
      <p className="email-delivery">
        Captured
        {email.capturedAt ? (
          <>
            {' '}
            at <LocalTime value={email.capturedAt} />
          </>
        ) : null}
        . Not sent.
      </p>
    );
  if (state === 'sent' && email.sentAt)
    return (
      <p className="email-delivery">
        Emailed to {emailRecipient(email, showAddress)} at{' '}
        <LocalTime value={email.sentAt} />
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
export function EmailList({
  emails,
  showAddress = false,
}: {
  emails: CustomerEmail[];
  showAddress?: boolean;
}) {
  return (
    <section className="panel detail-card">
      <h2>Emails</h2>
      {emails.length === 0 ? (
        <p>No emails have been queued yet.</p>
      ) : (
        <ul className="email-list">
          {emails.map((email, index) => (
            <li key={`${email.kind}:${email.createdAt}:${String(index)}`}>
              <strong>
                {email.recipientRole} · {kinds[email.kind]}
              </strong>
              <p>{email.subject}</p>
              <EmailDelivery email={email} showAddress={showAddress} />
              {email.status === 'captured' && (
                <p className="muted">
                  Demo: this email was not sent. This is exactly what the
                  customer would receive.
                </p>
              )}
              <details>
                <summary className="button outline">View full email</summary>
                {email.html ? (
                  <iframe
                    title={`${email.recipientRole} email: ${email.subject}`}
                    srcDoc={email.html}
                    sandbox=""
                    referrerPolicy="no-referrer"
                    style={{
                      width: '100%',
                      height: 650,
                      border: '1px solid #ececec',
                      background: '#ffffff',
                    }}
                  />
                ) : (
                  <pre
                    style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {email.body}
                  </pre>
                )}
                <details>
                  <summary>Plain text</summary>
                  <pre
                    style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {email.body}
                  </pre>
                </details>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
