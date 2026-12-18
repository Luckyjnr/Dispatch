export function replyStatusChange(
  email:
    | { status: string; sentAt: string | null; capturedAt: string | null }
    | undefined,
  history: ReadonlyArray<{ at: string; change: string }>,
) {
  if (!email) return null;
  const at =
    email.status === 'sent'
      ? email.sentAt
      : email.status === 'captured'
        ? email.capturedAt
        : null;
  if (!at) return null;
  const changed = history
    .filter((event) => Date.parse(event.at) > Date.parse(at))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .at(-1);
  return changed
    ? {
        at,
        label: email.status === 'sent' ? 'Sent' : 'Captured',
        change: changed.change,
      }
    : null;
}
