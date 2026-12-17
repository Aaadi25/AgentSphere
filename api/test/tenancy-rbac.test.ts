import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { addMember, api, auth, mkProject, mkTask, resetDb, signup } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('tenant isolation', () => {
  it("org B cannot read, list, or modify org A's data, and gets 404 (no existence leak)", async () => {
    const a = await signup('Org A'); const b = await signup('Org B');
    const proj = await mkProject(a.orgId, a.token); const task = await mkTask(a.orgId, a.token, proj.id);
    // B uses A's orgId in the URL
    expect((await api().get(`/api/v1/orgs/${a.orgId}/projects`).set(auth(b.token))).status).toBe(404);
    expect((await api().get(`/api/v1/orgs/${a.orgId}/tasks/${task.id}`).set(auth(b.token))).status).toBe(404);
    // B uses A's task id under B's own org
    expect((await api().get(`/api/v1/orgs/${b.orgId}/tasks/${task.id}`).set(auth(b.token))).status).toBe(404);
    expect((await api().patch(`/api/v1/orgs/${b.orgId}/tasks/${task.id}`).set(auth(b.token)).send({ version: 1, title: 'pwn' })).status).toBe(404);
    // attempted access is audit-logged as denied
    const log = await pool.query(`SELECT 1 FROM audit_logs WHERE org_id=$1 AND actor_id=$2 AND outcome='denied'`, [a.orgId, b.userId]);
    expect(log.rowCount).toBeGreaterThan(0);
    // data intact
    expect((await pool.query('SELECT title FROM tasks WHERE id=$1', [task.id])).rows[0].title).toBe('Task');
  });
  it("DB composite FKs reject creating a task in B's project from A (422)", async () => {
    const a = await signup('Org A2'); const b = await signup('Org B2');
    const bProj = await mkProject(b.orgId, b.token);
    const r = await api().post(`/api/v1/orgs/${a.orgId}/tasks`).set(auth(a.token)).send({ projectId: bProj.id, title: 'sneaky' });
    expect(r.status).toBe(422);
  });
  it("cannot assign a task to a user from another org (422)", async () => {
    const a = await signup('Org A3'); const b = await signup('Org B3');
    const p = await mkProject(a.orgId, a.token);
    const r = await api().post(`/api/v1/orgs/${a.orgId}/tasks`).set(auth(a.token)).send({ projectId: p.id, title: 't', assigneeId: b.userId });
    expect(r.status).toBe(422);
  });
});

describe('RBAC', () => {
  it('auditor is read-only; member cannot create projects; PM can', async () => {
    const o = await signup('Org R'); const p = await mkProject(o.orgId, o.token);
    const auditor = await addMember(o.orgId, 'auditor'); const member = await addMember(o.orgId, 'member'); const pm = await addMember(o.orgId, 'project_manager');
    expect((await api().get(`/api/v1/orgs/${o.orgId}/projects`).set(auth(auditor.token))).status).toBe(200);
    expect((await api().post(`/api/v1/orgs/${o.orgId}/tasks`).set(auth(auditor.token)).send({ projectId: p.id, title: 'x' })).status).toBe(403);
    expect((await api().post(`/api/v1/orgs/${o.orgId}/projects`).set(auth(member.token)).send({ key: 'MEM', name: 'x' })).status).toBe(403);
    expect((await api().post(`/api/v1/orgs/${o.orgId}/projects`).set(auth(pm.token)).send({ key: 'PMP', name: 'x' })).status).toBe(201);
  });
  it('member may edit only own/assigned tasks and cannot reassign', async () => {
    const o = await signup('Org R2'); const p = await mkProject(o.orgId, o.token);
    const m = await addMember(o.orgId, 'member');
    const others = await mkTask(o.orgId, o.token, p.id);
    const mine = await mkTask(o.orgId, o.token, p.id, { assigneeId: m.userId });
    expect((await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${others.id}`).set(auth(m.token)).send({ version: 1, title: 'x' })).status).toBe(403);
    expect((await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${mine.id}`).set(auth(m.token)).send({ version: 1, status: 'in_progress' })).status).toBe(200);
    expect((await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${mine.id}`).set(auth(m.token)).send({ version: 2, assigneeId: o.userId })).status).toBe(403);
  });
  it('platform admin flag grants no tenant access (least privilege)', async () => {
    const o = await signup('Org R3');
    const jwt = (await import('jsonwebtoken')).default;
    const admin = (await pool.query(`INSERT INTO users(email,name,password_hash,is_platform_admin) VALUES ('admin@example.com','A','x',true) RETURNING id`)).rows[0];
    const t = jwt.sign({ sid: 's', adm: true }, process.env.JWT_ACCESS_SECRET!, { subject: admin.id });
    expect((await api().get(`/api/v1/orgs/${o.orgId}/projects`).set(auth(t))).status).toBe(404);
  });
  it('error responses never leak stack traces and carry a request id', async () => {
    const r = await api().get('/api/v1/nope').set('x-request-id', 'abc-12345678');
    expect(r.status).toBe(404);
    expect(r.headers['x-request-id']).toBe('abc-12345678');
    expect(JSON.stringify(r.body)).not.toMatch(/at \w+|node_modules|\.ts:/);
  });
});
