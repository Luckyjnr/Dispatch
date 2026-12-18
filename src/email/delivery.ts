import type { EmailMessage } from './sender.js';

import { demoBanner, demoNoticeSlot } from './html.js';
export { escapeHtml } from './html.js';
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
      ? {
          html: message.html.includes(demoNoticeSlot)
            ? message.html.replace(demoNoticeSlot, () => demoBanner(notice))
            : `${demoBanner(notice)}\n${message.html}`,
        }
      : {}),
  };
}
