import { SendByteTransport, SendByteTransportError } from './sendbyte.js';
import { redirectEmail } from './delivery.js';
import nodemailer from 'nodemailer';
import { pool } from '../db/client.js';
import { config } from '../config/env.js';
import { logger } from '../lib/logger.js';
export type EmailMessage = {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  messageId: string;
  replyTo?: string;
};
export interface EmailTransport {
  sendMail(message: EmailMessage): Promise<unknown>;
}
export function assertMailHost(host: string, environment: string): void {
  if (
    environment !== 'production' &&
    host !== 'localhost' &&
    host !== '127.0.0.1' &&
    host !== 'mailpit'
  )
    throw new Error(
      'Outside production the email sender requires MAIL_HOST localhost, 127.0.0.1 or mailpit.',
    );
}
export function createTransport(): EmailTransport {
  if (config.MAIL_PROVIDER === 'sendbyte') {
    if (!config.SENDBYTE_API_KEY)
      throw new SendByteTransportError('SENDBYTE_AUTH');
    return new SendByteTransport(config.SENDBYTE_API_KEY);
  }
  assertMailHost(config.MAIL_HOST, config.NODE_ENV);
  return nodemailer.createTransport({
    // Compose exposes SMTP on IPv4 loopback only.
    host: config.MAIL_HOST === 'localhost' ? '127.0.0.1' : config.MAIL_HOST,
    port: config.MAIL_PORT,
    secure: false,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 30000,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  });
}
export function mailErrorCode(error: unknown): string {
  if (error instanceof SendByteTransportError) return error.code;
  // Never persist provider responses/messages, recipient details, or bodies.
  const allowed = new Set([
    'ECONNECTION',
    'ETIMEDOUT',
    'ECONNREFUSED',
    'ECONNRESET',
    'ENOTFOUND',
    'EAI_AGAIN',
    'ESOCKET',
    'EAUTH',
    'EENVELOPE',
    'EMESSAGE',
    'ESTREAM',
    'ETLS',
    'EPROTOCOL',
    'EDNS',
  ]);
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    allowed.has(error.code)
  )
    return error.code;
  return 'SEND_FAILED';
}
type ClaimedEmail = {
  id: string;
  dedupeKey: string;
  toEmail: string;
  subject: string;
  body: string;
  html: string | null;
  attempts: number;
  status: 'pending' | 'failed';
  createdAt: Date;
};
export async function sendPendingEmails({
  limit = 20,
  transport,
}: { limit?: number; transport?: EmailTransport } = {}) {
  const capture = config.EMAIL_DELIVERY === 'capture';
  if (!capture && config.MAIL_PROVIDER === 'smtp')
    assertMailHost(config.MAIL_HOST, config.NODE_ENV);
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error('Email limit must be a positive integer.');
  const mailer = capture ? undefined : (transport ?? createTransport());
  const client = await pool.connect();
  let connectionError: Error | undefined;
  const onClientError = (error: Error) => {
    connectionError = error;
  };
  client.on('error', onClientError);
  function assertConnection() {
    if (connectionError) throw connectionError;
  }
  const counts = {
    sent: 0,
    pending: 0,
    failed: 0,
    ...(capture ? { captured: 0 } : {}),
  };
  let inTransaction = false;
  try {
    await client.query('BEGIN');
    inTransaction = true;
    // Row locks make the UPDATE safe; session advisory locks retain exclusivity
    // after COMMIT while SMTP runs. They disappear automatically on disconnect.
    // PostgreSQL may evaluate a lock predicate before LIMIT, so release ALL locks
    // owned by this dedicated connection in finally, including unreturned rows.
    const claimed = await client.query<ClaimedEmail>(
      `
      UPDATE emails SET ${
        capture
          ? 'attempts = attempts'
          : `attempts = CASE WHEN attempts < 5 THEN attempts + 1 ELSE attempts END,
        status = CASE WHEN attempts >= 5 THEN 'failed'::email_status ELSE status END,
        last_error_code = CASE WHEN attempts >= 5 THEN 'RETRY_LIMIT' ELSE last_error_code END`
      }
      WHERE status = 'pending' AND id IN (
        SELECT id FROM emails WHERE status = 'pending'
          AND pg_try_advisory_lock(hashtextextended('dispatch-email:' || id::text, 0))
        ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
      ) RETURNING id, dedupe_key AS "dedupeKey", to_email AS "toEmail", subject, body, html, attempts, status, created_at AS "createdAt"
    `,
      [limit],
    );
    await client.query('COMMIT');
    inTransaction = false;
    claimed.rows.sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    );
    for (const email of claimed.rows) {
      assertConnection();
      if (email.status === 'failed') {
        counts.failed += 1;
        continue;
      }
      if (capture) {
        await client.query(
          "UPDATE emails SET status = 'captured', captured_at = now(), last_error_code = null WHERE id = $1",
          [email.id],
        );
        counts.captured = (counts.captured ?? 0) + 1;
        continue;
      }
      if (!mailer) throw new Error('Email transport is not available.');
      let providerId: string | null = null;
      try {
        const result: unknown = await mailer.sendMail(
          redirectEmail(
            {
              from: config.MAIL_FROM,
              ...(config.MAIL_REPLY_TO
                ? { replyTo: config.MAIL_REPLY_TO }
                : {}),
              to: email.toEmail,
              subject: email.subject,
              text: email.body,
              ...(email.html ? { html: email.html } : {}),
              messageId: `<${email.id}@dispatch.local>`,
            },
            config.MAIL_REDIRECT_TO,
          ),
        );
        if (
          typeof result === 'object' &&
          result !== null &&
          'providerId' in result &&
          typeof result.providerId === 'string'
        )
          providerId = result.providerId;
      } catch (error) {
        const code = mailErrorCode(error);
        const permanent = new Set([
          'SENDBYTE_AUTH',
          'SENDBYTE_DOMAIN_NOT_VERIFIED',
          'SENDBYTE_BAD_REQUEST',
          'SENDBYTE_IDEMPOTENCY_CONFLICT',
        ]).has(code);
        await client.query(
          "UPDATE emails SET status = CASE WHEN attempts >= 5 OR $3 THEN 'failed'::email_status ELSE 'pending'::email_status END, last_error_code = $2 WHERE id = $1",
          [email.id, code, permanent],
        );
        logger.warn(
          { err: { code }, emailId: email.id },
          'Customer email could not be sent',
        );
        if (permanent || email.attempts >= 5) counts.failed += 1;
        else counts.pending += 1;
        continue;
      }
      // A DB error after SMTP acceptance is not a transport failure. Leave it
      // pending for recovery; SMTP is at-least-once across a process/DB crash.
      assertConnection();
      await client.query(
        "UPDATE emails SET status = 'sent', sent_at = now(), last_error_code = null, provider_id = $2 WHERE id = $1",
        [email.id, providerId],
      );
      counts.sent += 1;
    }
    return counts;
  } finally {
    try {
      if (inTransaction) await client.query('ROLLBACK');
      await client.query('SELECT pg_advisory_unlock_all()');
      client.release();
    } catch (error) {
      logger.error(
        {
          err: {
            errorClass:
              error instanceof Error ? error.constructor.name : 'UnknownError',
          },
        },
        'Email sender connection cleanup failed',
      );
      client.release(true);
    } finally {
      client.removeListener('error', onClientError);
    }
  }
}
