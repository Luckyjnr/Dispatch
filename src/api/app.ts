import { publicVersion } from './version.js';
import { refundListQuery, runListQuery } from '../../shared/admin-pages.js';
import { refundList, runList, runDetail } from './admin-data.js';
import { readEvaluations } from './evaluations.js';
import { withoutEmailAddresses } from './privacy.js';
import { withoutToolNames } from '../agent/escalation-reasons.js';
import {
  staffDirectory,
  staffName,
  withoutStaffEmails,
} from '../auth/staff.js';
import { getSettings, changeApprovalLimit } from '../settings/service.js';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { refunds } from '../db/schema.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { config } from '../config/env.js';
import { sendPendingEmails, type EmailTransport } from '../email/sender.js';
import { sendPendingSlack, type SlackSenderOptions } from '../slack/sender.js';
import { logger } from '../lib/logger.js';
import type { RefundGateway } from '../refunds/gateway.js';
import { RefundError } from '../refunds/errors.js';
import {
  approveRefund,
  executeRefund,
  rejectRefund,
} from '../refunds/service.js';
import {
  login,
  loginLimiter,
  logout,
  requireAdmin,
  requireUser,
  type ApiEnv,
} from './auth.js';
import { ApiError, jsonBody, query, validate } from './errors.js';
import { activity, dashboardSummary, pendingApprovals } from './data.js';
import { complaintDetail, complaintList, inboxQuery } from './inbox.js';
import { readLatestTest, type LatestTest } from './latest-test.js';

const empty = z.strictObject({});
const idParams = z.strictObject({ id: z.uuid() });
const loginBody = z.strictObject({
  email: z.email().max(254).trim().toLowerCase(),
  password: z.string().min(1).max(1024),
});

export function createApp(
  options: {
    gateway?: RefundGateway;
    emailTransport?: EmailTransport;
    slack?: SlackSenderOptions;
    latestTest?: () => Promise<LatestTest>;
  } = {},
) {
  const app = new Hono<ApiEnv>();
  async function decisionError(id: string, error: unknown): Promise<never> {
    if (error instanceof RefundError && error.code === 'INVALID_STATUS') {
      const [refund] = await db
        .select()
        .from(refunds)
        .where(eq(refunds.id, id));
      if (refund?.rejectedBy)
        throw new ApiError(
          409,
          'INVALID_STATUS',
          `Already rejected by ${staffName(refund.rejectedBy, await staffDirectory(db)) ?? 'Team member'}`,
        );
      if (refund?.approvedBy)
        throw new ApiError(
          409,
          'INVALID_STATUS',
          `Already approved by ${staffName(refund.approvedBy, await staffDirectory(db)) ?? 'Team member'}`,
        );
    }
    throw error;
  }

  async function flushEmails() {
    try {
      await sendPendingEmails({ transport: options.emailTransport });
    } catch (error) {
      logger.error(
        {
          err: {
            errorClass:
              error instanceof Error ? error.constructor.name : 'UnknownError',
          },
        },
        'Pending customer emails could not be sent',
      );
    }
  }
  async function flushSlack() {
    try {
      await sendPendingSlack({
        ...options.slack,
        maxWaitMs: 0,
        limit: 5,
        scriptRun: false,
      });
    } catch (error) {
      logger.error(
        {
          err: {
            errorClass:
              error instanceof Error ? error.constructor.name : 'UnknownError',
          },
        },
        'Pending Slack notifications could not be sent',
      );
    }
  }
  app.use('/api/*', secureHeaders());
  app.use(
    '/api/*',
    cors({
      origin: config.WEB_ORIGIN,
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'OPTIONS'],
      allowHeaders: ['Content-Type'],
    }),
  );
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) =>
        c.json(
          {
            error: {
              code: 'BODY_TOO_LARGE',
              message: 'The request body is too large.',
            },
          },
          413,
        ),
    }),
  );
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (['POST', 'PUT'].includes(c.req.method)) {
      if (c.req.header('Origin') !== config.WEB_ORIGIN)
        throw new ApiError(
          403,
          'ORIGIN_NOT_ALLOWED',
          'This request origin is not allowed.',
        );
      if (
        c.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase() !==
        'application/json'
      )
        throw new ApiError(415, 'JSON_REQUIRED', 'Send the request as JSON.');
    }
    await next();
  });
  app.onError((error, c) => {
    if (
      (error instanceof ApiError && error.status < 500) ||
      error instanceof RefundError
    ) {
      logger.info({ code: error.code }, 'API request refused');
    } else {
      // Only allowlisted diagnostics: driver errors can contain SQL and bodies.
      const err: { errorClass: string; code?: string; constraint?: string } = {
        errorClass: error.constructor.name,
      };
      for (const candidate of [error, error.cause]) {
        if (
          typeof candidate !== 'object' ||
          candidate === null ||
          !('code' in candidate) ||
          typeof candidate.code !== 'string' ||
          !/^[0-9A-Z]{5}$/.test(candidate.code)
        )
          continue;
        err.code = candidate.code;
        if (
          'constraint' in candidate &&
          typeof candidate.constraint === 'string'
        )
          err.constraint = candidate.constraint;
        break;
      }
      logger.error({ err }, 'API request failed');
    }
    if (error instanceof ApiError)
      return c.json(
        { error: { code: error.code, message: error.message } },
        error.status,
      );
    if (error instanceof RefundError)
      return c.json(
        { error: { code: error.code, message: error.message } },
        error.code === 'INVALID_STATUS' ? 409 : 400,
      );
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'The request could not be completed. Please try again.',
        },
      },
      500,
    );
  });
  app.notFound((c) =>
    c.json(
      { error: { code: 'NOT_FOUND', message: 'This endpoint was not found.' } },
      404,
    ),
  );

  app.get('/api/health', (c) => {
    query(c, empty);
    return c.json({
      ok: true,
      version: publicVersion(process.env.DISPATCH_VERSION),
    });
  });
  app.post('/api/auth/login', loginLimiter(), async (c) => {
    query(c, empty);
    const input = await jsonBody(c, loginBody);
    return c.json(await login(c, input.email, input.password));
  });
  app.use('/api/*', requireUser);
  app.use('/api/*', async (c, next) => {
    // Sessions may be opened/closed by viewers; every business write is admin-only.
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) &&
      c.req.path !== '/api/auth/logout' &&
      c.get('user').role !== 'admin'
    )
      throw new ApiError(
        403,
        'FORBIDDEN',
        'Demo account: you can look around but not approve or pay.',
      );
    await next();
    if (!c.res.headers.get('Content-Type')?.includes('application/json'))
      return;
    if (c.req.path === '/api/me' && c.get('user').role === 'admin') return;
    const body: unknown = await c.res.clone().json();
    const named = withoutStaffEmails(body, await staffDirectory(db));
    const safe =
      c.get('user').role === 'viewer' ? withoutToolNames(named) : named;
    const headers = new Headers(c.res.headers);
    headers.delete('Content-Length');
    c.res = new Response(JSON.stringify(safe), {
      status: c.res.status,
      headers,
    });
  });

  app.get('/api/settings', async (c) => {
    query(c, empty);
    const directory = await staffDirectory(db);
    const value = await getSettings();
    return c.json({
      ...value,
      updatedBy: staffName(value.updatedBy, directory),
      changes: value.changes.map((change) => ({
        ...change,
        user: staffName(change.user, directory),
      })),
    });
  });
  app.put('/api/settings/approval-limit', requireAdmin, async (c) => {
    query(c, empty);
    const { cents } = await jsonBody(
      c,
      z.strictObject({ cents: z.number().int() }),
    );
    const value = await changeApprovalLimit(cents, c.get('user').email);
    const directory = await staffDirectory(db);
    return c.json({
      ...value,
      updatedBy: staffName(value.updatedBy, directory),
      changes: value.changes.map((change) => ({
        ...change,
        user: staffName(change.user, directory),
      })),
    });
  });
  app.post('/api/auth/logout', async (c) => {
    query(c, empty);
    await jsonBody(c, empty);
    await logout(c);
    return c.json({ ok: true });
  });
  app.get('/api/me', (c) => {
    query(c, empty);
    const user = c.get('user');
    return c.json({
      displayName: user.displayName,
      role: user.role,
      ...(user.role === 'admin' ? { email: user.email } : {}),
    });
  });
  app.get('/api/dashboard/summary', async (c) => {
    query(c, empty);
    return c.json({
      ...(await dashboardSummary()),
      latestTest: await (options.latestTest ?? readLatestTest)(),
    });
  });
  app.get('/api/approvals', async (c) => {
    query(c, empty);
    return c.json(await pendingApprovals());
  });
  app.post('/api/refunds/:id/approve', requireAdmin, async (c) => {
    query(c, empty);
    const { id } = validate(idParams, c.req.param());
    await jsonBody(c, empty);
    try {
      await approveRefund(id, c.get('user').email);
    } catch (error) {
      await decisionError(id, error);
    }
    const gateway =
      options.gateway ??
      (await import('../refunds/stripe-gateway.js')).stripeGateway;
    const refund = await executeRefund(id, gateway);
    if (!refund)
      throw new ApiError(404, 'NOT_FOUND', 'The refund was not found.');
    await flushEmails();
    await flushSlack();
    return c.json({ status: refund.status });
  });
  app.post('/api/refunds/:id/reject', requireAdmin, async (c) => {
    query(c, empty);
    const { id } = validate(idParams, c.req.param());
    await jsonBody(c, empty);
    const refund = await rejectRefund(id, c.get('user').email).catch(
      (error: unknown) => decisionError(id, error),
    );
    await flushEmails();
    await flushSlack();
    return c.json({ status: refund.status });
  });
  app.get('/api/activity', async (c) => {
    const { limit } = query(
      c,
      z.strictObject({
        limit: z.coerce.number().int().min(1).max(100).default(20),
      }),
    );
    return c.json(await activity(limit));
  });
  app.get('/api/refunds', async (c) => {
    const data = await refundList(query(c, refundListQuery));
    return c.json(
      c.get('user').role === 'viewer' ? withoutEmailAddresses(data) : data,
    );
  });
  app.get('/api/agent-runs', async (c) => {
    const data = await runList(query(c, runListQuery));
    return c.json(
      c.get('user').role === 'viewer' ? withoutEmailAddresses(data) : data,
    );
  });
  app.get('/api/agent-runs/:id', async (c) => {
    query(c, empty);
    const { id } = validate(idParams, c.req.param());
    return c.json(await runDetail(id, c.get('user').role));
  });
  app.get('/api/tests', async (c) => {
    query(c, empty);
    return c.json(withoutEmailAddresses(await readEvaluations()));
  });
  app.get('/api/complaints', async (c) => {
    return c.json(await complaintList(query(c, inboxQuery)));
  });
  app.get('/api/complaints/:id', async (c) => {
    query(c, empty);
    const { id } = validate(idParams, c.req.param());
    return c.json(await complaintDetail(id, c.get('user').role));
  });
  return app;
}

export const app = createApp();
