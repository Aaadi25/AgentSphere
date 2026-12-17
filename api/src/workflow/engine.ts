import type { PoolClient } from 'pg';
import { tasksRepo } from '../modules/tasks/tasks.repo';

export type RuleEvent = 'task.created' | 'task.status_changed' | 'task.assigned';

/**
 * Runs the project's enabled rules for an event INSIDE the caller's transaction, so rule effects commit or roll back with
 * the task change. Rule actions never trigger further rules (no recursion). Notification dedupe keys include rule + task + version.
 */
export async function applyRules(c: PoolClient, orgId: string, task: any, event: RuleEvent) {
  const rules = (await c.query(
    `SELECT id, conditions, actions FROM workflow_rules WHERE org_id=$1 AND project_id=$2 AND trigger_event=$3 AND enabled ORDER BY created_at, id`,
    [orgId, task.project_id, event])).rows;
  let cur = task;
  for (const r of rules) {
    const cond = r.conditions ?? {};
    if (cond.toStatus && cond.toStatus !== cur.status) continue;
    if (cond.priority && cond.priority !== cur.priority) continue;
    for (const act of r.actions as any[]) {
      if (act.type === 'notify') {
        const member = await c.query('SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2', [orgId, act.userId]);
        if (member.rowCount) await tasksRepo.notifyOnce(c, { orgId, userId: act.userId, type: 'workflow.notify', dedupeKey: `rule-${r.id}-task-${cur.id}-v${cur.version}`, payload: { taskId: cur.id, title: cur.title, rule: r.id } });
      } else if (act.type === 'set_priority' && cur.priority !== act.priority) {
        const u = await c.query(`UPDATE tasks SET priority=$4, version=version+1, updated_at=now() WHERE org_id=$1 AND id=$2 AND version=$3 RETURNING *`, [orgId, cur.id, cur.version, act.priority]);
        if (u.rowCount) {
          await tasksRepo.addActivity(c, { orgId, projectId: cur.project_id, taskId: cur.id, actorId: null as any, type: 'workflow.applied', version: u.rows[0].version, changes: { priority: { from: cur.priority, to: act.priority }, ruleId: r.id } });
          cur = u.rows[0];
        }
      }
    }
  }
  return cur;
}
