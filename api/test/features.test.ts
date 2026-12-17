import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { S3Storage, setStorage, type Storage } from '../src/integrations/storage';
import { sign } from '../src/modules/webhooks/webhooks.routes';
import { addMember, api, auth, mkProject, mkTask, resetDb, signup } from './helpers';

beforeAll(resetDb);
afterAll(async () => { setStorage(undefined); await pool.end(); });
const P = (o: string, p: string) => `/api/v1/orgs/${o}${p}`;

describe('workflow rules', () => {
  it('set_priority on create and notify on done run in the same transaction, with activity and dedupe', async () => {
    const o = await signup('WF Org'); const p = await mkProject(o.orgId, o.token); const m = await addMember(o.orgId, 'member');
    expect((await api().post(P(o.orgId, '/workflow-rules')).set(auth(o.token)).send({ projectId: p.id, name: 'urgent by default', trigger: 'task.created', actions: [{ type: 'set_priority', priority: 'urgent' }] })).status).toBe(201);
    expect((await api().post(P(o.orgId, '/workflow-rules')).set(auth(o.token)).send({ projectId: p.id, name: 'tell member', trigger: 'task.status_changed', conditions: { toStatus: 'done' }, actions: [{ type: 'notify', userId: m.userId }] })).status).toBe(201);
    const t = await mkTask(o.orgId, o.token, p.id);
    const got = (await api().get(P(o.orgId, `/tasks/${t.id}`)).set(auth(o.token))).body.data;
    expect(got.priority).toBe('urgent'); expect(got.version).toBe(2);
    const hist = (await api().get(P(o.orgId, `/tasks/${t.id}/activity`)).set(auth(o.token))).body.data.map((e: any) => e.type);
    expect(hist).toEqual(['task.created', 'workflow.applied']);
    let v = got.version; for (const status of ['in_progress', 'done']) v = (await api().patch(P(o.orgId, `/tasks/${t.id}`)).set(auth(o.token)).send({ version: v, status })).body.data.version;
    expect((await pool.query(`SELECT count(*)::int n FROM notifications WHERE user_id=$1 AND type='workflow.notify'`, [m.userId])).rows[0].n).toBe(1);
  });
  it('rejects cross-tenant targets, foreign projects, bad actions and unauthorised roles', async () => {
    const a = await signup('WF A'); const b = await signup('WF B'); const pa = await mkProject(a.orgId, a.token); const mem = await addMember(a.orgId, 'member');
    const rule = { projectId: pa.id, name: 'r', trigger: 'task.assigned', actions: [{ type: 'notify', userId: b.userId }] };
    expect((await api().post(P(a.orgId, '/workflow-rules')).set(auth(a.token)).send(rule)).status).toBe(422);
    expect((await api().post(P(b.orgId, '/workflow-rules')).set(auth(b.token)).send({ ...rule, actions: [{ type: 'set_priority', priority: 'low' }] })).status).toBe(404);
    expect((await api().post(P(a.orgId, '/workflow-rules')).set(auth(a.token)).send({ ...rule, actions: [{ type: 'delete_everything' }] })).status).toBe(400);
    expect((await api().post(P(a.orgId, '/workflow-rules')).set(auth(mem.token)).send({ ...rule, actions: [{ type: 'set_priority', priority: 'low' }] })).status).toBe(403);
    expect((await api().get(P(b.orgId, '/workflow-rules')).set(auth(b.token))).body.data).toHaveLength(0);
  });
  it('disabled rules do not run', async () => {
    const o = await signup('WF Off'); const p = await mkProject(o.orgId, o.token);
    const r = await api().post(P(o.orgId, '/workflow-rules')).set(auth(o.token)).send({ projectId: p.id, name: 'x', trigger: 'task.created', actions: [{ type: 'set_priority', priority: 'high' }], enabled: false });
    expect((await mkTask(o.orgId, o.token, p.id)).priority).toBe('medium');
    expect((await api().patch(P(o.orgId, `/workflow-rules/${r.body.data.id}`)).set(auth(o.token)).send({ enabled: true })).status).toBe(200);
    expect((await mkTask(o.orgId, o.token, p.id)).priority).toBe('high');
    expect((await api().delete(P(o.orgId, `/workflow-rules/${r.body.data.id}`)).set(auth(o.token))).status).toBe(204);
  });
});

describe('attachments (object storage)', () => {
  const objects = new Map<string, number>();
  const fake: Storage = { presignPut: async (k) => `https://fake-bucket/put/${k}`, presignGet: async (k) => `https://fake-bucket/get/${k}`, head: async (k) => (objects.has(k) ? { size: objects.get(k)! } : null), remove: async (k) => { objects.delete(k); } };
  beforeAll(() => setStorage(fake));
  const meta = { filename: 'spec v1.pdf', contentType: 'application/pdf', sizeBytes: 1234 };
  async function setup(name: string) { const o = await signup(name); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id); return { o, t }; }

  it('full flow: presign -> upload -> register -> list -> download -> delete', async () => {
    const { o, t } = await setup('Att Org');
    const up = await api().post(P(o.orgId, `/tasks/${t.id}/attachments/upload-url`)).set(auth(o.token)).send(meta);
    expect(up.status).toBe(200); expect(up.body.data.objectKey.startsWith(`${o.orgId}/${t.id}/`)).toBe(true);
    objects.set(up.body.data.objectKey, 1234); // simulates the browser PUT to the bucket
    const reg = await api().post(P(o.orgId, `/tasks/${t.id}/attachments`)).set(auth(o.token)).send({ ...meta, objectKey: up.body.data.objectKey });
    expect(reg.status).toBe(201);
    expect((await api().post(P(o.orgId, `/tasks/${t.id}/attachments`)).set(auth(o.token)).send({ ...meta, objectKey: up.body.data.objectKey })).status).toBe(409);
    expect((await api().get(P(o.orgId, `/tasks/${t.id}/attachments`)).set(auth(o.token))).body.data).toHaveLength(1);
    expect((await api().get(P(o.orgId, `/attachments/${reg.body.data.id}/download-url`)).set(auth(o.token))).body.data.url).toContain('/get/');
    expect((await api().delete(P(o.orgId, `/attachments/${reg.body.data.id}`)).set(auth(o.token))).status).toBe(204);
  });
  it('validates type, size, missing upload, size mismatch and foreign object keys', async () => {
    const { o, t } = await setup('Att Org 2'); const url = P(o.orgId, `/tasks/${t.id}/attachments`);
    expect((await api().post(`${url}/upload-url`).set(auth(o.token)).send({ ...meta, contentType: 'application/x-msdownload' })).status).toBe(400);
    expect((await api().post(`${url}/upload-url`).set(auth(o.token)).send({ ...meta, sizeBytes: 30_000_000 })).status).toBe(400);
    const key = `${o.orgId}/${t.id}/abc-file.pdf`;
    expect((await api().post(url).set(auth(o.token)).send({ ...meta, objectKey: key })).status).toBe(422); // never uploaded
    objects.set(key, 999);
    expect((await api().post(url).set(auth(o.token)).send({ ...meta, objectKey: key })).status).toBe(422); // size mismatch
    expect((await api().post(url).set(auth(o.token)).send({ ...meta, objectKey: 'some-other-org/other-task/x.pdf' })).status).toBe(400);
  });
  it('is tenant- and role-scoped; reports 503 when storage is not configured', async () => {
    const { o, t } = await setup('Att Org 3'); const other = await signup('Att Other'); const aud = await addMember(o.orgId, 'auditor');
    expect((await api().post(P(other.orgId, `/tasks/${t.id}/attachments/upload-url`)).set(auth(other.token)).send(meta)).status).toBe(404);
    expect((await api().post(P(o.orgId, `/tasks/${t.id}/attachments/upload-url`)).set(auth(aud.token)).send(meta)).status).toBe(403);
    setStorage(null);
    expect((await api().post(P(o.orgId, `/tasks/${t.id}/attachments/upload-url`)).set(auth(o.token)).send(meta)).status).toBe(503);
    setStorage(fake);
  });
  it('S3Storage signs URLs offline (real presigning, no network)', async () => {
    const url = await new S3Storage().presignPut('org/task/file.pdf', 'application/pdf', 10);
    expect(url).toContain('test-bucket'); expect(url).toContain('X-Amz-Signature='); expect(url).toContain('X-Amz-Expires=300');
  });
});

describe('calendar feed (iCalendar)', () => {
  it('lists open tasks with due dates, escapes text, folds long lines, is tenant-scoped', async () => {
    const o = await signup('Cal Org'); const other = await signup('Cal Other'); const p = await mkProject(o.orgId, o.token);
    await mkTask(o.orgId, o.token, p.id, { title: 'Ship, review; deploy ' + 'x'.repeat(100), dueDate: '2027-02-03' });
    await mkTask(o.orgId, o.token, p.id, { title: 'no due date' });
    const done = await mkTask(o.orgId, o.token, p.id, { title: 'finished', dueDate: '2027-02-04' });
    let v = 1; for (const status of ['in_progress', 'done']) v = (await api().patch(P(o.orgId, `/tasks/${done.id}`)).set(auth(o.token)).send({ version: v, status })).body.data.version;
    const r = await api().get(P(o.orgId, '/calendar.ics')).set(auth(o.token));
    expect(r.status).toBe(200); expect(r.headers['content-type']).toContain('text/calendar');
    expect(r.text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true); expect(r.text).toContain('DTSTART;VALUE=DATE:20270203'); expect(r.text).toContain('Ship\\, review\; deploy');
    expect(r.text).not.toContain('no due date'); expect(r.text).not.toContain('finished');
    expect(r.text.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect((await api().get(P(other.orgId, '/calendar.ics')).set(auth(other.token))).text).not.toContain('Ship');
    expect((await api().get(P(o.orgId, '/calendar.ics')).set(auth(other.token))).status).toBe(404);
  });
});

describe('signed inbound webhook', () => {
  async function ctx() { const o = await signup('Hook Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id); return { o, t }; }
  const secret = 'webhook-secret-0123456789';
  const post = (raw: string, ts = String(Math.floor(Date.now() / 1000)), sig = sign(secret, ts, raw)) => api().post('/api/v1/webhooks/inbound').set('content-type', 'application/json').set('x-ws-timestamp', ts).set('x-ws-signature', sig).send(raw);

  it('accepts a valid signature once and ignores the duplicate delivery', async () => {
    const { o, t } = await ctx(); const raw = JSON.stringify({ id: 'evt_1_' + t.id, orgId: o.orgId, taskId: t.id, type: 'ci.build_passed', data: { build: 42 } });
    const a = await post(raw); const b = await post(raw);
    expect(a.status).toBe(202); expect(b.status).toBe(200); expect(b.body.data.duplicate).toBe(true);
    expect((await pool.query(`SELECT count(*)::int n FROM activity_events WHERE task_id=$1 AND type='integration.ci.build_passed'`, [t.id])).rows[0].n).toBe(1);
  });
  it('rejects bad, tampered, stale and malformed signatures (401) and unknown tasks (404)', async () => {
    const { o, t } = await ctx(); const raw = JSON.stringify({ id: 'evt_2_' + t.id, orgId: o.orgId, taskId: t.id, type: 'ci.x', data: {} });
    const ts = String(Math.floor(Date.now() / 1000));
    expect((await post(raw, ts, 'a'.repeat(64))).status).toBe(401);
    expect((await post(raw, ts, sign(secret, ts, raw + ' '))).status).toBe(401); // signed a different body
    const old = String(Math.floor(Date.now() / 1000) - 3600); expect((await post(raw, old, sign(secret, old, raw))).status).toBe(401);
    expect((await post(raw, ts, 'nothex')).status).toBe(401);
    expect((await api().post('/api/v1/webhooks/inbound').set('content-type', 'application/json').send(raw)).status).toBe(401);
    const missing = JSON.stringify({ id: 'evt_3', orgId: o.orgId, taskId: '00000000-0000-4000-8000-000000000000', type: 'ci.x' });
    expect((await post(missing)).status).toBe(404);
  });
  it("a task id from another org is not found (no cross-tenant write)", async () => {
    const a = await ctx(); const b = await signup('Hook B');
    const raw = JSON.stringify({ id: 'evt_4_' + a.t.id, orgId: b.orgId, taskId: a.t.id, type: 'ci.x', data: {} });
    expect((await post(raw)).status).toBe(404);
  });
  it('rejects a validly signed but malformed payload (400)', async () => {
    expect((await post(JSON.stringify({ id: '', type: 'Bad Type' }))).status).toBe(400);
  });
});

describe('platform admin', () => {
  async function admin() {
    const u = (await pool.query(`INSERT INTO users(email,name,password_hash,is_platform_admin) VALUES ($1,'Admin','x',true) RETURNING id`, [`admin${Date.now()}@example.com`])).rows[0];
    return { id: u.id as string, token: jwt.sign({ sid: 's', adm: true }, process.env.JWT_ACCESS_SECRET!, { subject: u.id, expiresIn: 600 }) };
  }
  it('is forbidden for tenant owners; sees only counts and org metadata', async () => {
    const o = await signup('Adm Org'); const p = await mkProject(o.orgId, o.token); await mkTask(o.orgId, o.token, p.id, { title: 'TOP-SECRET-TITLE' });
    expect((await api().get('/api/v1/admin/overview').set(auth(o.token))).status).toBe(403);
    expect((await api().get('/api/v1/admin/overview')).status).toBe(401);
    const a = await admin(); const ov = await api().get('/api/v1/admin/overview').set(auth(a.token));
    expect(ov.status).toBe(200); expect(ov.body.data.organizations).toBeGreaterThan(0);
    const orgs = await api().get('/api/v1/admin/organizations?limit=5').set(auth(a.token));
    expect(orgs.body.data[0]).toHaveProperty('member_count'); expect(JSON.stringify(orgs.body)).not.toContain('TOP-SECRET-TITLE');
  });
  it('rights are checked against the DB on every call (revocation is immediate)', async () => {
    const a = await admin(); expect((await api().get('/api/v1/admin/overview').set(auth(a.token))).status).toBe(200);
    await pool.query('UPDATE users SET is_platform_admin=false WHERE id=$1', [a.id]);
    expect((await api().get('/api/v1/admin/overview').set(auth(a.token))).status).toBe(403);
  });
  it('disabling a user blocks login and kills refresh tokens; admins cannot be disabled; action is audited', async () => {
    const a = await admin(); const victim = await signup('Victim Org'); const peer = await admin();
    expect((await api().patch(`/api/v1/admin/users/${victim.userId}/active`).set(auth(a.token)).send({ isActive: false })).status).toBe(204);
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: victim.refresh })).status).toBe(401);
    expect((await api().post('/api/v1/auth/login').send({ email: victim.email, password: 'correct-horse-battery' })).status).toBe(401);
    expect((await api().patch(`/api/v1/admin/users/${peer.id}/active`).set(auth(a.token)).send({ isActive: false })).status).toBe(404);
    expect((await pool.query(`SELECT 1 FROM audit_logs WHERE action='admin.user.disable' AND resource_id=$1`, [victim.userId])).rowCount).toBe(1);
  });
  it('lists failed jobs and refuses to replay non-delivery jobs', async () => {
    const a = await admin();
    const id = (await pool.query(`INSERT INTO failed_jobs(queue,job_id,name,data,error,attempts) VALUES ('notifications','j-${Date.now()}','sweep','{}','x',1) RETURNING id`)).rows[0].id;
    expect((await api().get('/api/v1/admin/failed-jobs').set(auth(a.token))).body.data.length).toBeGreaterThan(0);
    expect((await api().post(`/api/v1/admin/failed-jobs/${id}/replay`).set(auth(a.token))).status).toBe(422);
    expect((await api().post('/api/v1/admin/failed-jobs/999999/replay').set(auth(a.token))).status).toBe(404);
  });
});

describe('observability', () => {
  it('exposes Prometheus metrics including the version-conflict counter', async () => {
    const o = await signup('Metric Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    await api().patch(P(o.orgId, `/tasks/${t.id}`)).set(auth(o.token)).send({ version: 99, title: 'stale' });
    const m = await api().get('/metrics');
    expect(m.status).toBe(200); expect(m.text).toContain('http_requests_total'); expect(m.text).toMatch(/task_version_conflicts_total [1-9]/);
    expect(m.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // ids are normalised: label cardinality stays bounded
  });
});
