export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character] ?? character,
  );
}

export const demoNoticeSlot = '<!--dispatch-demo-notice-->';

export function demoBanner(notice: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:12px 24px;background:#eef9df;color:#24351b;font:13px/1.5 Arial,sans-serif;border-bottom:1px solid #d4dfc7">${escapeHtml(notice)}</td></tr></table>`;
}
