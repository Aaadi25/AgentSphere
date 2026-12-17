import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from '../config';
import { logger } from '../lib/logger';

export const QUEUE_NOTIFICATIONS = 'notifications';
export const JOB_OPTS = { attempts: 5, backoff: { type: 'exponential' as const, delay: 1000 }, removeOnComplete: 1000, removeOnFail: false };

// Producer connection fails fast when Redis is down so API requests never hang on a queue.
let producer: Redis | undefined; let queue: Queue | undefined;
export function notificationQueue(): Queue {
  if (!queue) {
    producer = new Redis(config.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1 });
    producer.on('error', () => {});
    queue = new Queue(QUEUE_NOTIFICATIONS, { connection: producer });
    queue.on('error', () => {});
  }
  return queue;
}
const withTimeout = <T>(p: Promise<T>, ms = 1500) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('queue timeout')), ms))]);

/** Best-effort enqueue. A deterministic jobId means enqueuing the same notification twice creates one job. */
export async function enqueueNotification(notificationId: string, suffix = ''): Promise<void> {
  try { await withTimeout(notificationQueue().add('deliver', { notificationId }, { ...JOB_OPTS, jobId: `notif-${notificationId}${suffix}` })); }
  catch (err) { logger.warn({ err: String(err), notificationId }, 'enqueue failed; the sweeper job will pick this up'); }
}
export async function closeQueues() { await queue?.close().catch(() => {}); await producer?.quit().catch(() => {}); queue = undefined; producer = undefined; }

/** Test hook: swap the queue (e.g. a fake that rejects) to simulate a Redis outage. */
export const __setQueueForTest = (q: Pick<Queue, 'add'> | undefined) => { queue = q as Queue | undefined; };
