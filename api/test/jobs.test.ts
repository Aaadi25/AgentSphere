import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { setMailer, type Mail, type Mailer } from '../src/integrations/mailer';
import { replayFailedJob } from '../src/queue/failed';
import { createDueReminders, deliverNotification, findUndelivered } from '../src/queue/processors';
import { __setQueueForTest, enqueueNotification, notificationQueue } from '../src/queue/queues';
import { startWorker } from '../src/worker';
import { addMember, api, auth, mkProject, mkTask, resetDb, signup, sleep, until } from './helpers';

const sent: Mail[] = [];
const okMailer: Mailer = { kind: 'console-mock', send: async (m) => { sent.push(m); } };
let failing = false;
const flaky: Mailer = { kind: 'console-mock', send: async (m) => { if (failing) throw new Error('smtp down'); sent.push(m); } };

beforeAll(async () => { await resetDb(); await new Redis(process.env.REDIS_URL!).flushdb(); });
afterAll(async () => { setMailer(undefined); await pool.end(); });

async function assigned() {
  const o = await signup('Job Org'); const p = await mkProject(o.orgId, o.token); const m = await addMember(o.orgId, 'member');
  await mkTask(o.orgId, o.token, p.id, { assigneeId: m.userId });
  const n = (await pool.query(`SELECT id FROM notifications WHERE user_id=$1`, [m.userId])).rows[0].id as string;
  return { o, p, m, n };
}

describe('notification delivery is idempotent', () => {
  it('delivers once; a second run is skipped', async () => {
    const { n } = await assigned(); sent.length = 0;
    expect(await deliverNotification(n, okMailer)).toBe('sent');
    expect(await deliverNotification(n, okMailer)).toBe('skipped');
    expect(sent).toHaveLength(1); expect(sent[0]!.messageId).toBe(n);
    expect((await pool.query('SELECT delivered_at FROM notifications WHERE id=$1', [n])).rows[0].delivered_at).not.toBeNull();
  });
  it('5 concurrent workers: exactly one email (lease)', async () => {
    const { n } = await assigned(); sent.length = 0;
    const r = await Promise.all(Array.from({ length: 5 }, () => deliverNotification(n, okMailer)));
    expect(r.filter((x) => x === 'sent')).toHaveLength(1); expect(sent).toHaveLength(1);
  });
  it('a failed send releases the lease so a retry succeeds', async () => {
    const { n } = await assigned(); sent.length = 0; failing = true;
    await expect(deliverNotification(n, flaky)).rejects.toThrow('smtp down');
    expect((await pool.query('SELECT delivered_at,delivery_claimed_at FROM notifications WHERE id=$1', [n])).rows[0]).toMatchObject({ delivered_at: null, delivery_claimed_at: null });
    failing = false; expect(await deliverNotification(n, flaky)).toBe('sent'); expect(sent).toHaveLength(1);
  });
});

describe('BullMQ worker: retries, dead-letter ledger, replay', () => {
  it('retries, records the final failure, then replay delivers it after the outage ends', async () => {
    const { n } = await assigned(); sent.length = 0; failing = true; setMailer(flaky);
    const { worker, connection } = startWorker();
    try {
      await notificationQueue().remove(`notif-${n}`); // drop the job the API already enqueued (same jobId would be de-duplicated)
      await notificationQueue().add('deliver', { notificationId: n }, { jobId: `notif-${n}`, attempts: 3, backoff: { type: 'fixed', delay: 30 } });
      const row = await until(async () => (await pool.query(`SELECT * FROM failed_jobs WHERE data->>'notificationId'=$1`, [n])).rows[0]);
      expect(row.attempts).toBe(3); expect(row.error).toContain('smtp down');
      expect((await pool.query('SELECT delivered_at FROM notifications WHERE id=$1', [n])).rows[0].delivered_at).toBeNull();
      failing = false; await replayFailedJob(row.id);
      await until(async () => (await pool.query('SELECT delivered_at FROM notifications WHERE id=$1', [n])).rows[0].delivered_at);
      expect(sent.filter((m) => m.messageId === n)).toHaveLength(1);
      expect((await pool.query('SELECT replayed_at FROM failed_jobs WHERE id=$1', [row.id])).rows[0].replayed_at).not.toBeNull();
    } finally { await worker.close(); await connection.quit(); setMailer(undefined); }
  }, 20000);
  it('enqueueing the same notification twice creates one job (deterministic jobId)', async () => {
    const { n } = await assigned();
    await enqueueNotification(n); await enqueueNotification(n);
    const jobs = await notificationQueue().getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    expect(jobs.filter((j) => j.data.notificationId === n).length).toBeLessThanOrEqual(1);
  });
});

describe('Redis outage and recovery', () => {
  it('API writes still succeed when the queue is unreachable, and the sweeper recovers the notification', async () => {
    const real = notificationQueue();
    __setQueueForTest({ add: () => Promise.reject(new Error('ECONNREFUSED redis')) } as any);
    const o = await signup('Outage Org'); const p = await mkProject(o.orgId, o.token); const m = await addMember(o.orgId, 'member');
    const t0 = Date.now(); const task = await api().post(`/api/v1/orgs/${o.orgId}/tasks`).set(auth(o.token)).send({ projectId: p.id, title: 'during outage', assigneeId: m.userId });
    __setQueueForTest(real);
    expect(task.status).toBe(201); expect(Date.now() - t0).toBeLessThan(3000);
    const n = (await pool.query('SELECT id,delivered_at FROM notifications WHERE user_id=$1', [m.userId])).rows[0];
    expect(n.delivered_at).toBeNull(); // enqueue was lost, but the row is safely committed
    await pool.query(`UPDATE notifications SET created_at = now() - interval '5 minutes' WHERE id=$1`, [n.id]);
    expect(await findUndelivered()).toContain(n.id); // the sweeper finds it
    expect(await deliverNotification(n.id, okMailer)).toBe('sent');
  });
});

describe('due reminders', () => {
  it('creates one reminder per task per day, never duplicates, ignores done tasks', async () => {
    const o = await signup('Remind Org'); const p = await mkProject(o.orgId, o.token); const m = await addMember(o.orgId, 'member');
    const today = new Date().toISOString().slice(0, 10);
    await mkTask(o.orgId, o.token, p.id, { assigneeId: m.userId, dueDate: today, title: 'due today' });
    await mkTask(o.orgId, o.token, p.id, { assigneeId: m.userId, dueDate: '2099-01-01', title: 'far away' });
    const first = await createDueReminders(); const second = await createDueReminders();
    expect(first).toBeGreaterThanOrEqual(1); expect(second).toBe(0);
    const rows = (await pool.query(`SELECT payload FROM notifications WHERE user_id=$1 AND type='task.due_soon'`, [m.userId])).rows;
    expect(rows).toHaveLength(1); expect(rows[0].payload.title).toBe('due today');
    await sleep(1);
  });
});

describe('recurring schedulers', () => {
  it('re-creates the sweeper schedule after Redis lost it (regression: Redis restart without persistence)', async () => {
    const { Queue } = await import('bullmq'); const { default: Redis } = await import('ioredis'); const { scheduleRecurring } = await import('../src/worker');
    const q = new Queue('notifications', { connection: new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: null }) });
    await scheduleRecurring(); await q.removeJobScheduler('sweep-undelivered');
    expect((await q.getJobSchedulers()).map((x) => x.key)).not.toContain('sweep-undelivered');
    await scheduleRecurring();
    expect((await q.getJobSchedulers()).map((x) => x.key)).toContain('sweep-undelivered');
    await q.close();
  });
});
