import { pool } from '../db/pool';
import { AppError, notFound } from '../lib/errors';
import { enqueueNotification } from './queues';

export async function recordFailedJob(f: { queue: string; jobId: string; name: string; data: unknown; error: string; attempts: number }) {
  await pool.query(
    `INSERT INTO failed_jobs(queue,job_id,name,data,error,attempts) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (queue, job_id) DO UPDATE SET error = EXCLUDED.error, attempts = EXCLUDED.attempts, failed_at = now(), replayed_at = NULL`,
    [f.queue, f.jobId, f.name, JSON.stringify(f.data ?? {}), f.error.slice(0, 2000), f.attempts]);
}

/** Controlled recovery: re-enqueue a recorded failure under a new job id. Safe because delivery is idempotent. */
export async function replayFailedJob(id: number): Promise<void> {
  const r = await pool.query('SELECT * FROM failed_jobs WHERE id=$1', [id]);
  const job = r.rows[0];
  if (!job) throw notFound('Failed job');
  if (job.name !== 'deliver') throw new AppError(422, 'NOT_REPLAYABLE', 'Only notification delivery jobs can be replayed');
  await enqueueNotification(job.data.notificationId, `-replay-${Date.now()}`);
  await pool.query('UPDATE failed_jobs SET replayed_at = now() WHERE id=$1', [id]);
}
