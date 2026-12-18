export function emailDeliveryState(email?: {
  status: string;
  sentAt: string | null;
  lastErrorCode: string | null;
}) {
  if (!email) return 'not_queued';
  if (email.status === 'captured') return 'captured';
  if (email.status === 'sent' && email.sentAt) return 'sent';
  if (email.status === 'failed') return 'failed';
  if (email.status === 'pending' && email.lastErrorCode !== null)
    return 'retrying';
  return 'waiting';
}

export function emailRecipient(
  email: { toEmail: string; recipientRole: 'Customer' | 'Approver' },
  showAddress = false,
) {
  return showAddress
    ? email.toEmail
    : email.recipientRole === 'Customer'
      ? 'the customer'
      : 'the approver';
}
