import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { previewEmails } from '../email/preview-samples.js';
import { escapeHtml } from '../email/html.js';
import { redirectEmail } from '../email/delivery.js';

const folder = resolve('email-previews');
try {
  await mkdir(folder, { recursive: true });
  for (const [name, email] of Object.entries(previewEmails())) {
    await writeFile(resolve(folder, `${name}.html`), email.html);
    await writeFile(resolve(folder, `${name}.txt`), email.body);
    const demo = redirectEmail(
      {
        from: 'Dispatch <refunds@dispatch.local>',
        to: 'customer@example.test',
        subject: email.subject,
        text: email.body,
        html: email.html,
        messageId: '<preview@dispatch.local>',
      },
      'demo@example.test',
    );
    await writeFile(resolve(folder, `${name}-demo.html`), demo.html ?? '');
  }
  const items = Object.entries(previewEmails())
    .map(
      ([name, email]) =>
        `<li style="margin:16px 0"><strong>${escapeHtml(email.subject)}</strong><br><a href="${name}.html">${name}</a> · <a href="${name}-demo.html">Demo redirect</a> · <a href="${name}.txt">Plain text</a></li>`,
    )
    .join('');
  await writeFile(
    resolve(folder, 'index.html'),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dispatch email previews</title><body style="font-family:Geist,system-ui,sans-serif;background:#f7f7f5;color:#111111;margin:32px auto;padding:24px;max-width:600px"><h1>Dispatch email previews</h1><p>Offline samples. No email has been sent. The logo loads from the public Dispatch site after deployment.</p><ul>${items}</ul></body></html>`,
  );
  console.log(`Email previews written to ${folder}. No emails were sent.`);
} catch (err) {
  console.error('Could not write email previews.', {
    errorClass: err instanceof Error ? err.name : 'UnknownError',
  });
  process.exitCode = 1;
}
