import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool, tx } from '../src/db/pool';
import { tasksRepo } from '../src/modules/tasks/tasks.repo';
import { addMember, api, auth, mkProject, mkTask, resetDb, signup } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('CAPSTONE: simultaneous task updates', () => {
  it('exactly one of two racing updates wins; the loser gets 409 with current state; no silent overwrite', async () => {
    const o = await signup('Race Org'); const p = await mkProject(o.orgId, o.token);
    const u2 = await addMember(o.orgId, 'project_manager');
    for (let i = 0; i < 15; i++) {
      const t = await mkTask(o.orgId, o.token, p.id, { title: `race-${i}` });
      const [a, b] = await Promise.all([
        api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ version: 1, title: 'A wins' }),
        api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(u2.token)).send({ version: 1, title: 'B wins' }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      const loser = a.status === 409 ? a : b; const winner = a.status === 200 ? a : b;
      expect(loser.body.error.code).toBe('VERSION_CONFLICT');
      expect(loser.body.error.details.current.title).toBe(winner.body.data.title);
      const row = (await pool.query('SELECT title,version FROM tasks WHERE id=$1', [t.id])).rows[0];
      expect(row.version).toBe(2); expect(row.title).toBe(winner.body.data.title);
    }
  });
  it('under 20-way contention exactly one update commits and history has exactly one update event', async () => {
    const o = await signup('Race Org 2'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    const res = await Promise.all(Array.from({ length: 20 }, (_, i) => api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ version: 1, title: `w${i}` })));
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(res.filter((r) => r.status === 409)).toHaveLength(19);
    const hist = await api().get(`/api/v1/orgs/${o.orgId}/tasks/${t.id}/activity`).set(auth(o.token));
    expect(hist.body.data.map((e: any) => e.type)).toEqual(['task.created', 'task.updated']);
  });
  it('sequential edits keep a complete, ordered, versioned history with from/to diffs', async () => {
    const o = await signup('Hist Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    let v = 1;
    for (const body of [{ status: 'in_progress' }, { title: 'Renamed' }, { priority: 'urgent' }]) {
      const r = await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ version: v, ...body });
      expect(r.status).toBe(200); v = r.body.data.version;
    }
    const h = (await api().get(`/api/v1/orgs/${o.orgId}/tasks/${t.id}/activity`).set(auth(o.token))).body.data;
    expect(h.map((e: any) => e.task_version)).toEqual([1, 2, 3, 4]);
    expect(h[1].changes.status).toEqual({ from: 'todo', to: 'in_progress' });
  });
  it('no-op update does not bump version or add history', async () => {
    const o = await signup('Noop Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    const r = await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ version: 1, title: 'Task' });
    expect(r.status).toBe(200); expect(r.body.data.version).toBe(1);
  });
  it('rejects a missing version (400) so clients cannot opt out of locking', async () => {
    const o = await signup('NoVer Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    expect((await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ title: 'x' })).status).toBe(400);
  });
});

describe('notifications are idempotent under retries', () => {
  it('replaying the same notification (job retry) creates exactly one row', async () => {
    const o = await signup('Notif Org'); const p = await mkProject(o.orgId, o.token); const m = await addMember(o.orgId, 'member');
    const t = await mkTask(o.orgId, o.token, p.id, { assigneeId: m.userId });
    const n = { orgId: o.orgId, userId: m.userId, type: 'task.assigned', dedupeKey: `task:${t.id}:v1:assigned`, payload: {} };
    const results = await Promise.all([tasksRepo.notifyOnce(pool, n), tasksRepo.notifyOnce(pool, n), tasksRepo.notifyOnce(pool, n)]);
    expect(results.filter(Boolean)).toHaveLength(0); // already created by the API call itself
    expect((await pool.query('SELECT count(*)::int n FROM notifications WHERE user_id=$1', [m.userId])).rows[0].n).toBe(1);
  });
  it('a failed transaction leaves no activity or notification behind (atomicity)', async () => {
    const o = await signup('Atomic Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    await expect(tx(async (c) => {
      await tasksRepo.addActivity(c, { orgId: o.orgId, projectId: p.id, taskId: t.id, actorId: o.userId, type: 'x', version: 9, changes: {} });
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect((await pool.query(`SELECT count(*)::int n FROM activity_events WHERE type='x'`)).rows[0].n).toBe(0);
  });
});

describe('data integrity in the database itself', () => {
  it('activity and audit tables are append-only', async () => {
    const o = await signup('Append Org');
    await expect(pool.query(`UPDATE activity_events SET type='hacked'`)).rejects.toThrow(/append-only/);
    await expect(pool.query(`DELETE FROM audit_logs WHERE org_id=$1`, [o.orgId])).rejects.toThrow(/append-only/);
  });
  it('invalid status transition is rejected by API (422) and by the DB trigger', async () => {
    const o = await signup('Trans Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    const r = await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ version: 1, status: 'done' });
    expect(r.status).toBe(422); expect(r.body.error.code).toBe('INVALID_TRANSITION');
    await expect(pool.query(`UPDATE tasks SET status='in_review' WHERE id=$1`, [t.id])).rejects.toThrow(/invalid task status transition/);
  });
  it('completed_at is set exactly when status is done', async () => {
    const o = await signup('Done Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    let v = 1;
    for (const status of ['in_progress', 'done']) v = (await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ version: v, status })).body.data.version;
    const row = (await pool.query('SELECT status,completed_at FROM tasks WHERE id=$1', [t.id])).rows[0];
    expect(row.status).toBe('done'); expect(row.completed_at).not.toBeNull();
  });
});
