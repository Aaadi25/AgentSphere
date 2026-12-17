import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from './config';
import { pool } from './db/pool';
import { logger } from './lib/logger';
import { recordFailedJob } from './queue/failed';
import { createDueReminders, deliverNotification, findUndelivered } from './queue/processors';
import { enqueueNotification, JOB_OPTS, QUEUE_NOTIFICATIONS } from './queue/queues';

export function startWorker(opts: { concurrency?: number } = {}) {
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on('error', () => {});
  const worker = new Worker(QUEUE_NOTIFICATIONS, async (job: Job) => {
    if (job.name === 'deliver') return deliverNotification(job.data.notificationId);
    if (job.name === 'sweep') { for (const id of await findUndelivered()) await enqueueNotification(id); return; }
    if (job.name === 'reminders') return createDueReminders();
    throw new Error(`unknown job ${job.name}`);
  }, { connection, concurrency: opts.concurrency ?? 5 });
  worker.on('error', (err) => logger.warn({ err: String(err) }, 'worker error'));
  // Only the FINAL failure is recorded in the ledger (dead-letter); intermediate failures are just retried.
  worker.on('failed', (job, err) => {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      recordFailedJob({ queue: QUEUE_NOTIFICATIONS, jobId: String(job.id), name: job.name, data: job.data, error: err.message, attempts: job.attemptsMade })
        .catch((e) => logger.error({ err: String(e) }, 'could not record failed job'));
    }
  });
  return { worker, connection };
}

/** Idempotent. The schedulers live in Redis, so if Redis restarts WITHOUT persistence they vanish: the worker re-asserts them every minute. */
export async function scheduleRecurring(shared?: Queue) {
  const own = !shared;
  const q = shared ?? new Queue(QUEUE_NOTIFICATIONS, { connection: new Redis(config.REDIS_URL, { maxRetriesPerRequest: null }) });
  try {
    await q.upsertJobScheduler('sweep-undelivered', { every: 60_000 }, { name: 'sweep', opts: { ...JOB_OPTS, attempts: 1 } });
    await q.upsertJobScheduler('due-reminders', { every: 15 * 60_000 }, { name: 'reminders', opts: { ...JOB_OPTS, attempts: 1 } });
  } finally { if (own) await q.close(); }
}

if (process.argv[1]?.endsWith('worker.ts')) {
  const { worker, connection } = startWorker();
  const schedConn = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null }); schedConn.on('error', () => {});
  const schedQueue = new Queue(QUEUE_NOTIFICATIONS, { connection: schedConn });
  let scheduling = false;
  const ensureSchedules = async () => {
    if (scheduling) return; scheduling = true;       // do not pile up calls while Redis is down
    try { await scheduleRecurring(schedQueue); } catch (e) { logger.error({ err: String(e) }, 'could not schedule recurring jobs'); } finally { scheduling = false; }
  };
  void ensureSchedules(); setInterval(() => void ensureSchedules(), 60_000).unref();
  logger.info('worker started');
  // Graceful shutdown: finish the job in flight, then exit. Un-acked jobs are retried by BullMQ after a restart.
  const stop = async (sig: string) => {
    logger.info({ sig }, 'worker shutting down');
    await worker.close(); await connection.quit().catch(() => {}); await pool.end().catch(() => {}); process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM')); process.on('SIGINT', () => void stop('SIGINT'));
  setTimeout(() => {}, 0);
}
