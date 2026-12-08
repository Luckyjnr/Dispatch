import { describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { config } from '../src/config/env.js';
import { createWorker, WORKER_LOCK } from '../src/worker/runner.js';

function fixture(pool: pg.Pool) {
  const order: string[] = [];
  const jobs = {
    reconcile: vi.fn(() => {
      order.push('reconcile');
      return Promise.resolve({ succeeded: 1 });
    }),
    payout: vi.fn(() => {
      order.push('payout');
      return Promise.resolve({ paid: 1 });
    }),
    email: vi.fn(() => {
      order.push('email');
      return Promise.resolve({ sent: 1 });
    }),
    slack: vi.fn(() => {
      order.push('slack');
      return Promise.resolve({ sent: 1 });
    }),
  };
  const log = { info: vi.fn(), error: vi.fn() };
  return { jobs, log, order, worker: createWorker({ pool, jobs, log }) };
}
function newPool() {
  return new pg.Pool({ connectionString: config.TEST_DATABASE_URL });
}
describe('worker', () => {
  it('runs every job in order despite one failure and logs only safe error fields', async () => {
    const f = fixture(newPool());
    f.jobs.reconcile.mockImplementation(() => {
      f.order.push('reconcile');
      throw Object.assign(new Error('private data'), { code: 'ECONNRESET' });
    });
    try {
      await f.worker.tick();
      expect(f.order).toEqual(['reconcile', 'payout', 'email', 'slack']);
      expect(f.log.error).toHaveBeenCalledWith(
        { job: 'reconcile', errorClass: 'Error', code: 'ECONNRESET' },
        'Worker job failed',
      );
      expect(f.log.info).toHaveBeenCalledTimes(1);
    } finally {
      await f.worker.shutdown();
    }
  });
  it('skips a second worker while a tick holds the lock and shutdown waits then releases it', async () => {
    const first = fixture(newPool());
    const second = fixture(newPool());
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    first.jobs.reconcile.mockImplementation(async () => {
      entered();
      await blocked;
      return { succeeded: 1 };
    });
    try {
      const tick = first.worker.tick();
      await started;
      await second.worker.tick();
      expect(second.jobs.reconcile).not.toHaveBeenCalled();
      let closed = false;
      const shutdown = first.worker.shutdown().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(closed).toBe(false);
      release();
      await tick;
      await shutdown;
      await first.worker.tick();
      expect(first.jobs.reconcile).toHaveBeenCalledTimes(1);
      await second.worker.tick();
      expect(second.jobs.reconcile).toHaveBeenCalledTimes(1);
      const check = newPool();
      try {
        const result = await check.query<{ locked: boolean }>(
          'SELECT pg_try_advisory_lock($1) AS locked',
          [WORKER_LOCK],
        );
        expect(result.rows[0]?.locked).toBe(true);
      } finally {
        await check.end();
      }
    } finally {
      release();
      await second.worker.shutdown();
    }
  });
});
