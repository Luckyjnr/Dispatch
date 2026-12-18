import { SendByte, SendByteError } from '@sendbyte/node';
import { z } from 'zod';
import type { EmailMessage, EmailTransport } from './sender.js';
import { escapeHtml } from './delivery.js';

export const sendByteCodes = [
  'SENDBYTE_AUTH',
  'SENDBYTE_DOMAIN_NOT_VERIFIED',
  'SENDBYTE_RATE_LIMITED',
  'SENDBYTE_BAD_REQUEST',
  'SENDBYTE_SERVER',
  'SENDBYTE_NETWORK',
  'SENDBYTE_INVALID_RESPONSE',
  'SENDBYTE_IDEMPOTENCY_CONFLICT',
  'ETIMEDOUT',
] as const;
type Code = (typeof sendByteCodes)[number];
export class SendByteTransportError extends Error {
  constructor(readonly code: Code) {
    super(code);
    this.name = 'SendByteTransportError';
  }
}
function failureCode(error: unknown): Code {
  if (error instanceof SendByteTransportError) return error.code;
  if (!(error instanceof SendByteError)) return 'SENDBYTE_NETWORK';
  if (error.code === 'domain_not_verified')
    return 'SENDBYTE_DOMAIN_NOT_VERIFIED';
  if (error.status === 401 || error.status === 403) return 'SENDBYTE_AUTH';
  if (error.status === 429) return 'SENDBYTE_RATE_LIMITED';
  if (error.code === 'idempotency_conflict')
    return 'SENDBYTE_IDEMPOTENCY_CONFLICT';
  if (error.status >= 500) return 'SENDBYTE_SERVER';
  if (error.status >= 400) return 'SENDBYTE_BAD_REQUEST';
  if (error.status === 0) return 'SENDBYTE_NETWORK';
  return 'SENDBYTE_INVALID_RESPONSE';
}
export class SendByteTransport implements EmailTransport {
  constructor(
    private readonly key: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 10000,
  ) {}
  async sendMail(message: EmailMessage): Promise<{ providerId: string }> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const client = new SendByte(this.key, {
        maxAttempts: 1,
        timeoutMs: this.timeoutMs,
        fetch: (url, init) =>
          this.fetchImpl(url, { ...init, signal: controller.signal }),
      });
      const response: unknown = await Promise.race([
        client.emails.send({
          from: message.from,
          ...(message.replyTo ? { reply_to: message.replyTo } : {}),
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html ?? `<pre>${escapeHtml(message.text)}</pre>`,
          // The outbox's stable Message-ID survives retries and process restarts.
          idempotency_key: message.messageId,
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new SendByteTransportError('ETIMEDOUT'));
            controller.abort();
          }, this.timeoutMs);
        }),
      ]);
      const result = z
        .object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/) })
        .safeParse(response);
      if (!result.success)
        throw new SendByteTransportError('SENDBYTE_INVALID_RESPONSE');
      return { providerId: result.data.id };
    } catch (error) {
      // Discard the original error: it can contain provider bodies and recipients.
      throw new SendByteTransportError(failureCode(error));
    } finally {
      clearTimeout(timer);
    }
  }
}
