import { pool } from '../db/pool';
import { getMailer, type Mailer } from '../integrations/mailer';
import { logger } from '../lib/logger';
import { config } from '../config';

const LEASE_SECONDS = 120;
const SUBJECTS: Record<string, string> = { 'task.assigned': 'A task was assigned to you', 'task.completed': 'A task you created was completed', 'task.due_soon': 'A task is due soon', 'workflow.notify': 'Workflow notification' };

/**
 * Idempotent delivery. A lease (delivery_claimed_at) lets only one worker send at a time; delivered_at is set only after a
 * successful send. If the worker crashes between send and mark, the lease expires and the email may be sent again
 * (at-least-once, documented). The messageId equals the notification id so providers/clients can de-duplicate.
 */
export async function deliverNotification(notificationId: string, mailer: Mailer = getMailer()): Promise<'sent' | 'skipped'> {
  const claim = await pool.query(
    `UPDATE notifications n SET delivery_claimed_at = now(), delivery_attempts = delivery_attempts + 1
       WHERE n.id = $1 AND n.delivered_at IS NULL AND (n.delivery_claimed_at IS NULL OR n.delivery_claimed_at < now() - make_interval(secs => $2))
       RETURNING n.id, n.type, n.payload, n.user_id`, [notificationId, LEASE_SECONDS]);
  if (!claim.rowCount) return 'skipped'; // already delivered, or another worker holds the lease
  const row = claim.rows[0];
  try {
    const u = (await pool.query('SELECT email FROM users WHERE id=$1', [row.user_id])).rows[0];
    if (u) await mailer.send({ to: u.email, subject: SUBJECTS[row.type] ?? 'App notification', text: `${row.payload?.title ?? ''}\n\n${config.APP_URL}`, messageId: row.id });
    await pool.query('UPDATE notifications SET delivered_at = now(), delivery_claimed_at = NULL WHERE id = $1', [notificationId]);
    return 'sent';
  } catch (err) {
    await pool.query('UPDATE notifications SET delivery_claimed_at = NULL WHERE id = $1', [notificationId]); // release lease so a retry can run
    logger.warn({ notificationId, err: String(err) }, 'delivery failed, will retry');
    throw err;
  }
}

/** Safety net: enqueue undelivered notifications whose original enqueue was lost (Redis outage, API crash after commit). */
export async function findUndelivered(limit = 500): Promise<string[]> {
  return (await pool.query(`SELECT id FROM notifications WHERE delivered_at IS NULL AND created_at < now() - interval '30 seconds' ORDER BY created_at LIMIT $1`, [limit])).rows.map((r) => r.id);
}

/** Reminders for open tasks due within 24h. The dedupe key includes the due date, so running every 15 min never duplicates. */
export async function createDueReminders(): Promise<number> {
  const r = await pool.query(
    `INSERT INTO notifications (org_id, user_id, type, dedupe_key, payload)
     SELECT t.org_id, t.assignee_id, 'task.due_soon', 'task-' || t.id || '-due-' || t.due_date, jsonb_build_object('taskId', t.id, 'title', t.title, 'dueDate', t.due_date)
       FROM tasks t WHERE t.assignee_id IS NOT NULL AND t.status NOT IN ('done','cancelled')
        AND t.due_date >= current_date AND t.due_date <= current_date + 1
     ON CONFLICT (user_id, dedupe_key) DO NOTHING`);
  return r.rowCount ?? 0;
}
