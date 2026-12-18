import { renderEmail } from '../email/templates.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { redirectEmail } from '../email/delivery.js';

const address = z.email().safeParse(process.argv[2]);
if (!address.success) {
  console.log('INVALID_ADDRESS');
  process.exitCode = 1;
} else {
  let errorCode: (error: unknown) => string = () => 'SEND_FAILED';
  try {
    const { config } = await import('../config/env.js');
    const { createTransport, mailErrorCode } =
      await import('../email/sender.js');
    errorCode = mailErrorCode;
    const result: unknown = await createTransport().sendMail(
      redirectEmail(
        {
          from: config.MAIL_FROM,
          to: address.data,
          subject: 'Dispatch test email',
          text: 'Dispatch email delivery test.',
          html: renderEmail(
            {
              subject: 'Dispatch test email',
              body: 'Dispatch email delivery test.',
            },
            config.WEB_ORIGIN,
          ).html,
          messageId: `<${randomUUID()}@dispatch.local>`,
        },
        config.MAIL_REDIRECT_TO,
      ),
    );
    const id =
      typeof result === 'object' && result !== null
        ? 'providerId' in result
          ? result.providerId
          : 'messageId' in result
            ? result.messageId
            : undefined
        : undefined;
    console.log(`Success${typeof id === 'string' ? ` ${id}` : ''}`);
  } catch (error) {
    console.log(errorCode(error));
    process.exitCode = 1;
  }
}
