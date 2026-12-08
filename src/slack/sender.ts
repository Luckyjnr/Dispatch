import { setTimeout as delay } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pool } from '../db/client.js';
import * as schema from '../db/schema.js';
import { config } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { currentRefundMessage } from './outbox.js';
import type { SlackKind } from './messages.js';
export type SlackPost = (url: string, init: RequestInit) => Promise<Response>;
export type SlackSenderOptions = {
  limit?: number;
  maxWaitMs?: number;
  scriptRun?: boolean;
  webhookUrl?: string | null;
  post?: SlackPost;
  wait?: (ms: number) => Promise<void>;
};
export function retryAfterMs(value: string | null, now = Date.now()): number {
  if (value === null || !value.trim()) return 1000;
  const seconds = /^\d+(?:\.\d+)?$/.test(value.trim())
    ? Number(value)
    : (Date.parse(value) - now) / 1000;
  return Number.isFinite(seconds) && seconds >= 0
    ? Math.ceil(seconds * 1000)
    : 1000;
}
type Claimed = {
  id: string;
  refundId: string;
  kind: SlackKind;
  status: 'pending' | 'failed' | 'skipped';
  attempts: number;
  createdAt: Date;
};
export async function sendPendingSlack({
  limit = 20,
  maxWaitMs = 60000,
  scriptRun = false,
  webhookUrl = config.SLACK_WEBHOOK_URL,
  post = fetch,
  wait = delay,
}: SlackSenderOptions = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error('Slack batch limit must be a positive integer.');
  if (webhookUrl && !webhookUrl.startsWith('https://hooks.slack.com/services/'))
    throw new Error('Slack webhook configuration is invalid.');
  if (
    !Number.isSafeInteger(maxWaitMs) ||
    maxWaitMs < 0 ||
    maxWaitMs > 2_147_483_647
  )
    throw new Error(
      'Slack maxWaitMs must be a nonnegative timer-safe integer.',
    );
  const counts = { sent: 0, pending: 0, failed: 0, notConfigured: !webhookUrl };
  if (!webhookUrl) {
    logger.info('Slack not set up');
    return counts;
  }
  const client = await pool.connect();
  const reader = drizzle(client, { schema });
  let connectionError: Error | undefined;
  const onClientError = (error: Error) => {
    connectionError = error;
  };
  client.on('error', onClientError);
  function assertConnection() {
    if (connectionError) throw connectionError;
  }
  let inTransaction = false;
  try {
    await client.query('BEGIN');
    inTransaction = true;
    // Session locks retain the email sender's claim exclusivity after COMMIT;
    // no database transaction is held open while posting or waiting on Slack.
    const claimed = await client.query<Claimed>(
      `
      SELECT id, refund_id AS "refundId", kind, status, attempts, created_at AS "createdAt"
      FROM slack_notifications WHERE status = 'pending'
        AND pg_try_advisory_lock(hashtextextended('dispatch-slack:' || id::text, 0))
      ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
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
    for (const notification of claimed.rows) {
      assertConnection();
      // Refresh from the current DB row, especially the payout outcome of an
      // approval. Reuse this checked-out connection instead of starving the pool.
      const payload = await currentRefundMessage(
        reader,
        notification.refundId,
        notification.kind,
      );
      // Claiming is read-only. Consume an attempt immediately before POST,
      // rechecking pending to handle an old snapshot after another sender finishes.
      const attempt = await client.query<{ attempts: number }>(
        "UPDATE slack_notifications SET attempts = attempts + 1, payload = $2::jsonb WHERE id = $1 AND status = 'pending' AND attempts < 5 RETURNING attempts",
        [notification.id, JSON.stringify(payload)],
      );
      const postedAttempt = attempt.rows[0]?.attempts;
      if (postedAttempt === undefined) {
        const exhausted = await client.query(
          "UPDATE slack_notifications SET status = 'failed', last_error_code = coalesce(last_error_code, 'RETRY_LIMIT') WHERE id = $1 AND status = 'pending' AND attempts >= 5",
          [notification.id],
        );
        counts.failed += exhausted.rowCount ?? 0;
        continue;
      }
      let code: string | null = null;
      let causeCode: string | undefined;
      let backoff = 0;
      try {
        const response = await post(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
          redirect: 'manual',
        });
        if (response.status !== 200) {
          code = `SLACK_HTTP_${String(response.status)}`;
          if (response.status === 429)
            backoff = retryAfterMs(response.headers.get('retry-after'));
        }
        try {
          await response.body?.cancel();
        } catch (error) {
          logger.debug(
            {
              err: {
                code: 'SLACK_RESPONSE_CLEANUP',
                errorClass:
                  error instanceof Error
                    ? error.constructor.name
                    : 'UnknownError',
              },
            },
            'Slack response cleanup failed',
          );
        }
      } catch (error) {
        code =
          error instanceof Error &&
          (error.name === 'TimeoutError' || error.name === 'AbortError')
            ? 'SLACK_TIMEOUT'
            : 'SLACK_NETWORK';
        if (
          code === 'SLACK_NETWORK' &&
          typeof error === 'object' &&
          error !== null &&
          'cause' in error
        ) {
          const cause = error.cause;
          if (
            typeof cause === 'object' &&
            cause !== null &&
            'code' in cause &&
            typeof cause.code === 'string' &&
            /^[A-Z0-9_]{2,40}$/.test(cause.code)
          )
            causeCode = cause.code;
        }
      }
      assertConnection();
      if (code !== null) {
        await client.query(
          "UPDATE slack_notifications SET status = CASE WHEN attempts >= 5 THEN 'failed'::slack_notification_status ELSE 'pending'::slack_notification_status END, last_error_code = $2 WHERE id = $1",
          [notification.id, causeCode ? `${code}_${causeCode}` : code],
        );
        logger.warn(
          {
            err: { code, ...(causeCode ? { causeCode } : {}) },
            notificationId: notification.id,
          },
          'Slack notification could not be posted',
        );
        if (postedAttempt >= 5) counts.failed += 1;
        else counts.pending += 1;
        if (code === 'SLACK_HTTP_429') {
          if (scriptRun && backoff > 0 && backoff <= maxWaitMs)
            await wait(backoff);
          break;
        }
        continue;
      }
      await client.query(
        "UPDATE slack_notifications SET status = 'sent', sent_at = now(), last_error_code = null WHERE id = $1",
        [notification.id],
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
        'Slack sender connection cleanup failed',
      );
      client.release(true);
    } finally {
      client.removeListener('error', onClientError);
    }
  }
}
