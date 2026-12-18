import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { previewEmails } from '../email/preview-samples.js';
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
  console.log(`Email previews written to ${folder}. No emails were sent.`);
} catch (err) {
  console.error('Could not write email previews.', {
    errorClass: err instanceof Error ? err.name : 'UnknownError',
  });
  process.exitCode = 1;
}
