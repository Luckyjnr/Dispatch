import type { EmailMessage } from './sender.js';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
export function redirectEmail(
  message: EmailMessage,
  redirectTo?: string,
): EmailMessage {
  if (!redirectTo) return message;
  const notice = `Demo: originally for ${message.to}`;
  return {
    ...message,
    to: redirectTo,
    text: `${notice}\n\n${message.text}`,
    ...(message.html
      ? { html: `<p>${escapeHtml(notice)}</p>\n${message.html}` }
      : {}),
  };
}
