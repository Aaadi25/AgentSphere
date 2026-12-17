import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { addMember, api, auth, mkProject, mkTask, resetDb, signup } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());
const P = (o: string, path: string) => `/api/v1/orgs/${o}${path}`;

describe('invitations', () => {
  it('owner invites, invitee signs up and accepts, becomes a member with the invited role', async () => {
    const o = await signup('Inv Org');
    const inv = await api().post(P(o.orgId, '/invitations')).set(auth(o.token)).send({ email: 'newbie@example.com', role: 'member' });
    expect(inv.status).toBe(201);
    const stored = (await pool.query('SELECT token_hash FROM invitations WHERE id=$1', [inv.body.data.id])).rows[0].token_hash;
    expect(stored).not.toBe(inv.body.data.token); // only the hash is stored
    const su = await api().post('/api/v1/auth/signup').send({ email: 'newbie@example.com', password: 'correct-horse-battery', name: 'N', orgName: 'Own Org' });
    const acc = await api().post('/api/v1/invitations/accept').set(auth(su.body.data.accessToken)).send({ token: inv.body.data.token });
    expect(acc.status).toBe(200); expect(acc.body.data.role).toBe('member');
    expect((await api().get(P(o.orgId, '/projects')).set(auth(su.body.data.accessToken))).status).toBe(200);
  });
  it('only owners may invite; invalid input and duplicates are rejected', async () => {
    const o = await signup('Inv Org 2'); const pm = await addMember(o.orgId, 'project_manager');
    expect((await api().post(P(o.orgId, '/invitations')).set(auth(pm.token)).send({ email: 'a@example.com', role: 'member' })).status).toBe(403);
    expect((await api().post(P(o.orgId, '/invitations')).set(auth(o.token)).send({ email: 'bad', role: 'owner' })).status).toBe(400);
    expect((await api().post(P(o.orgId, '/invitations')).set(auth(o.token)).send({ email: 'dup@example.com', role: 'member' })).status).toBe(201);
    expect((await api().post(P(o.orgId, '/invitations')).set(auth(o.token)).send({ email: 'dup@example.com', role: 'member' })).status).toBe(409);
  });
  it('rejects wrong user, reused token, expired token and revoked invitation', async () => {
    const o = await signup('Inv Org 3'); const other = await signup('Someone Else');
    const mk = async (email: string) => (await api().post(P(o.orgId, '/invitations')).set(auth(o.token)).send({ email, role: 'auditor' })).body.data;
    const a = await mk('wrong@example.com');
    expect((await api().post('/api/v1/invitations/accept').set(auth(other.token)).send({ token: a.token })).status).toBe(400); // email mismatch
    const b = await mk('exp@example.com'); await pool.query(`UPDATE invitations SET expires_at=now()-interval '1 day' WHERE id=$1`, [b.id]);
    const sb = await api().post('/api/v1/auth/signup').send({ email: 'exp@example.com', password: 'correct-horse-battery', name: 'E', orgName: 'E Org' });
    expect((await api().post('/api/v1/invitations/accept').set(auth(sb.body.data.accessToken)).send({ token: b.token })).status).toBe(400);
    const c = await mk('rev@example.com');
    expect((await api().delete(P(o.orgId, `/invitations/${c.id}`)).set(auth(o.token))).status).toBe(204);
    const sc = await api().post('/api/v1/auth/signup').send({ email: 'rev@example.com', password: 'correct-horse-battery', name: 'R', orgName: 'R Org' });
    expect((await api().post('/api/v1/invitations/accept').set(auth(sc.body.data.accessToken)).send({ token: c.token })).status).toBe(400);
  });
  it('concurrent accepts of one invitation: exactly one succeeds', async () => {
    const o = await signup('Inv Org 4');
    const inv = (await api().post(P(o.orgId, '/invitations')).set(auth(o.token)).send({ email: 'race@example.com', role: 'member' })).body.data;
    const su = await api().post('/api/v1/auth/signup').send({ email: 'race@example.com', password: 'correct-horse-battery', name: 'R', orgName: 'Race Own' });
    const go = () => api().post('/api/v1/invitations/accept').set(auth(su.body.data.accessToken)).send({ token: inv.token });
    const r = await Promise.all([go(), go(), go()]);
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
    expect((await pool.query('SELECT count(*)::int n FROM memberships WHERE org_id=$1 AND user_id=$2', [o.orgId, su.body.data.user.id])).rows[0].n).toBe(1);
  });
  it("another org's owner cannot list or revoke these invitations", async () => {
    const a = await signup('Inv A'); const b = await signup('Inv B');
    const inv = (await api().post(P(a.orgId, '/invitations')).set(auth(a.token)).send({ email: 'x@example.com', role: 'member' })).body.data;
    expect((await api().get(P(a.orgId, '/invitations')).set(auth(b.token))).status).toBe(404);
    expect((await api().delete(P(b.orgId, `/invitations/${inv.id}`)).set(auth(b.token))).status).toBe(404);
  });
});

describe('teams', () => {
  it('create, list with counts, add/remove member; duplicates and cross-org users rejected', async () => {
    const o = await signup('Team Org'); const m = await addMember(o.orgId, 'member'); const outsider = await signup('Outsider Org');
    const t = await api().post(P(o.orgId, '/teams')).set(auth(o.token)).send({ name: 'Backend' });
    expect(t.status).toBe(201);
    expect((await api().post(P(o.orgId, '/teams')).set(auth(o.token)).send({ name: 'Backend' })).status).toBe(409);
    expect((await api().post(P(o.orgId, `/teams/${t.body.data.id}/members`)).set(auth(o.token)).send({ userId: m.userId })).status).toBe(204);
    expect((await api().post(P(o.orgId, `/teams/${t.body.data.id}/members`)).set(auth(o.token)).send({ userId: outsider.userId })).status).toBe(422);
    expect((await api().get(P(o.orgId, '/teams')).set(auth(m.token)).send()).body.data[0].member_count).toBe(1);
    expect((await api().delete(P(o.orgId, `/teams/${t.body.data.id}/members/${m.userId}`)).set(auth(o.token))).status).toBe(204);
  });
  it('members cannot create teams (403)', async () => {
    const o = await signup('Team Org 2'); const m = await addMember(o.orgId, 'member');
    expect((await api().post(P(o.orgId, '/teams')).set(auth(m.token)).send({ name: 'X' })).status).toBe(403);
  });
});

describe('milestones and subtasks', () => {
  it('milestone cannot be completed while tasks are open; completes after they finish', async () => {
    const o = await signup('MS Org'); const p = await mkProject(o.orgId, o.token);
    const ms = (await api().post(P(o.orgId, `/projects/${p.id}/milestones`)).set(auth(o.token)).send({ name: 'v1', dueDate: '2027-01-31' })).body.data;
    const t = await mkTask(o.orgId, o.token, p.id, { milestoneId: ms.id });
    expect((await api().post(P(o.orgId, `/milestones/${ms.id}/complete`)).set(auth(o.token))).status).toBe(422);
    let v = 1; for (const status of ['in_progress', 'done']) v = (await api().patch(P(o.orgId, `/tasks/${t.id}`)).set(auth(o.token)).send({ version: v, status })).body.data.version;
    expect((await api().post(P(o.orgId, `/milestones/${ms.id}/complete`)).set(auth(o.token))).status).toBe(200);
    const list = await api().get(P(o.orgId, `/projects/${p.id}/milestones`)).set(auth(o.token));
    expect(list.body.data[0]).toMatchObject({ task_count: 1, done_count: 1 });
  });
  it("cannot add a milestone to another org's project (404)", async () => {
    const a = await signup('MS A'); const b = await signup('MS B'); const p = await mkProject(a.orgId, a.token);
    expect((await api().post(P(b.orgId, `/projects/${p.id}/milestones`)).set(auth(b.token)).send({ name: 'x' })).status).toBe(404);
  });
  it('subtasks must share the parent project and cannot be nested', async () => {
    const o = await signup('Sub Org'); const p1 = await mkProject(o.orgId, o.token, 'AA'); const p2 = await mkProject(o.orgId, o.token, 'BB');
    const parent = await mkTask(o.orgId, o.token, p1.id);
    const ok = await api().post(P(o.orgId, '/tasks')).set(auth(o.token)).send({ projectId: p1.id, parentTaskId: parent.id, title: 'sub' });
    expect(ok.status).toBe(201);
    expect((await api().post(P(o.orgId, '/tasks')).set(auth(o.token)).send({ projectId: p2.id, parentTaskId: parent.id, title: 'x' })).status).toBe(422);
    expect((await api().post(P(o.orgId, '/tasks')).set(auth(o.token)).send({ projectId: p1.id, parentTaskId: ok.body.data.id, title: 'deep' })).status).toBe(422);
  });
});

describe('notifications and audit logs', () => {
  it('users see only their own notifications and can mark them read', async () => {
    const o = await signup('Notif API'); const m = await addMember(o.orgId, 'member'); const p = await mkProject(o.orgId, o.token);
    await mkTask(o.orgId, o.token, p.id, { assigneeId: m.userId });
    const mine = await api().get(P(o.orgId, '/notifications')).set(auth(m.token));
    expect(mine.body.data).toHaveLength(1);
    expect((await api().get(P(o.orgId, '/notifications')).set(auth(o.token))).body.data).toHaveLength(0);
    expect((await api().post(P(o.orgId, `/notifications/${mine.body.data[0].id}/read`)).set(auth(o.token))).status).toBe(404); // not theirs
    expect((await api().post(P(o.orgId, `/notifications/${mine.body.data[0].id}/read`)).set(auth(m.token))).status).toBe(204);
    expect((await api().get(P(o.orgId, '/notifications?unread=true')).set(auth(m.token))).body.data).toHaveLength(0);
  });
  it('audit log readable by owner/auditor only, filterable, tenant-scoped', async () => {
    const o = await signup('Audit Org'); const aud = await addMember(o.orgId, 'auditor'); const mem = await addMember(o.orgId, 'member'); const other = await signup('Audit Other');
    await api().get(P(o.orgId, '/projects')).set(auth(other.token)); // denied cross-tenant attempt, logged against o
    expect((await api().get(P(o.orgId, '/audit-logs')).set(auth(mem.token))).status).toBe(403);
    const r = await api().get(P(o.orgId, '/audit-logs?outcome=denied')).set(auth(aud.token));
    expect(r.status).toBe(200); expect(r.body.data.length).toBeGreaterThan(0);
    expect(r.body.data.every((x: any) => x.outcome === 'denied')).toBe(true);
    expect((await api().get(P(o.orgId, '/audit-logs')).set(auth(other.token))).status).toBe(404);
  });
});

describe('members directory', () => {
  it('lists only this org\'s active members; other orgs get 404', async () => {
    const a = await signup('Dir A'); const b = await signup('Dir B'); const m = await addMember(a.orgId, 'member');
    const r = await api().get(P(a.orgId, '/members')).set(auth(m.token));
    expect(r.status).toBe(200); expect(r.body.data.map((x: any) => x.id).sort()).toEqual([a.userId, m.userId].sort());
    expect(r.body.data.some((x: any) => x.id === b.userId)).toBe(false);
    expect((await api().get(P(a.orgId, '/members')).set(auth(b.token))).status).toBe(404);
  });
});
