import type pg from 'pg';

// A session lock stays held while jobs commit their own transactions.
export const WORKER_LOCK = 174813409;
type Job = () => Promise<unknown>;
type WorkerOptions = {
  pool: pg.Pool;
  jobs: { reconcile: Job; payout: Job; email: Job; slack: Job };
  log: {
    info: (counts: Record<string, unknown>, message: string) => void;
    error: (fields: Record<string, unknown>, message: string) => void;
  };
};
export function safeWorkerError(error: unknown) {
  const fields: { errorClass: string; code?: string } = {
    errorClass:
      error instanceof Error ? error.constructor.name : 'UnknownError',
  };
  for (const value of [
    error,
    error instanceof Error ? error.cause : undefined,
  ]) {
    if (
      typeof value === 'object' &&
      value !== null &&
      'code' in value &&
      typeof value.code === 'string' &&
      /^[A-Z0-9_]{2,40}$/.test(value.code)
    ) {
      fields.code = value.code;
      break;
    }
  }
  return fields;
}
export function createWorker({ pool, jobs, log }: WorkerOptions) {
  let stopping = false;
  let active: Promise<void> | undefined;
  async function runTick() {
    const counts: Record<string, unknown> = {};
    let client: pg.PoolClient | undefined;
    let locked = false;
    let connectionError: Error | undefined;
    const onError = (error: Error) => {
      connectionError = error;
    };
    try {
      client = await pool.connect();
      client.on('error', onError);
      const result = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [WORKER_LOCK],
      );
      locked = result.rows[0]?.locked === true;
      if (!locked) {
        counts.skipped = true;
        return;
      }
      for (const job of ['reconcile', 'payout', 'email', 'slack'] as const) {
        if (connectionError) throw connectionError;
        try {
          counts[job] = await jobs[job]();
        } catch (error) {
          counts[job] = { failed: true };
          log.error({ job, ...safeWorkerError(error) }, 'Worker job failed');
        }
      }
    } catch (error) {
      counts.failed = true;
      log.error(safeWorkerError(error), 'Worker tick failed');
    } finally {
      if (client) {
        try {
          if (locked && !connectionError)
            await client.query('SELECT pg_advisory_unlock($1)', [WORKER_LOCK]);
        } catch (error) {
          connectionError =
            error instanceof Error ? error : new Error('Lock release failed');
          log.error(safeWorkerError(error), 'Worker lock release failed');
        } finally {
          client.removeListener('error', onError);
          client.release(connectionError);
        }
      }
      log.info(counts, 'Worker tick completed');
    }
  }
  return {
    tick(): Promise<void> {
      if (stopping || active) return Promise.resolve();
      active = runTick().finally(() => {
        active = undefined;
      });
      return active;
    },
    async shutdown() {
      stopping = true;
      await active;
      await pool.end();
    },
  };
}
