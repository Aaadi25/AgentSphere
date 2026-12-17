import http from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { addMember, api, auth, mkProject, mkTask, resetDb, signup } from './helpers';

let hits: { token?: string; body: any }[] = []; let mode: 'ok' | '500' | '400' | 'hang' = 'ok';
const stub = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c));
  req.on('end', () => {
    hits.push({ token: req.headers['x-service-token'] as string, body: JSON.parse(b) });
    if (mode === 'hang') return; // simulate a hung service
    if (mode === '500') { res.writeHead(500).end('{}'); return; }
    if (mode === '400') { res.writeHead(422).end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, n: JSON.parse(b).tasks.length }));
  });
});
beforeAll(async () => { await resetDb(); await new Promise<void>((r) => stub.listen(45871, '127.0.0.1', r)); });
afterAll(async () => { stub.closeAllConnections(); stub.close(); await pool.end(); });
beforeEach(() => { hits = []; mode = 'ok'; });
const P = (o: string, rest: string) => `/api/v1/orgs/${o}/analytics/${rest}`;

describe('analytics integration', () => {
  it('sends only this org\'s tasks, with the service token', async () => {
    const a = await signup('An A'); const b = await signup('An B');
    const pa = await mkProject(a.orgId, a.token); const pb = await mkProject(b.orgId, b.token);
    await mkTask(a.orgId, a.token, pa.id); await mkTask(a.orgId, a.token, pa.id, { title: 'two' }); await mkTask(b.orgId, b.token, pb.id);
    const r = await api().get(P(a.orgId, 'project-health')).set(auth(a.token));
    expect(r.status).toBe(200); expect(r.body.meta.tasksAnalyzed).toBe(2);
    expect(hits[0]!.token).toBe('test-token-0123456789abcdef');
    expect(hits[0]!.body.tasks.every((t: any) => t.project_id === pa.id)).toBe(true);
  });
  it('auditor can read; unknown report 404; bad projectId 400; other tenant 404', async () => {
    const o = await signup('An C'); const aud = await addMember(o.orgId, 'auditor'); const other = await signup('An D');
    expect((await api().get(P(o.orgId, 'workload')).set(auth(aud.token))).status).toBe(200);
    expect((await api().get(P(o.orgId, 'nope')).set(auth(o.token))).status).toBe(404);
    expect((await api().get(P(o.orgId, 'workload?projectId=x')).set(auth(o.token))).status).toBe(400);
    expect((await api().get(P(o.orgId, 'workload')).set(auth(other.token))).status).toBe(404);
  });
  it('retries a 5xx once, then returns a safe 503', async () => {
    const o = await signup('An E'); mode = '500';
    const r = await api().get(P(o.orgId, 'workload')).set(auth(o.token));
    expect(r.status).toBe(503); expect(r.body.error.code).toBe('ANALYTICS_UNAVAILABLE');
    expect(hits).toHaveLength(2);
  });
  it('does not retry a 4xx (our bug, not transient)', async () => {
    const o = await signup('An F'); mode = '400';
    const r = await api().get(P(o.orgId, 'workload')).set(auth(o.token));
    expect(r.status).toBe(502); expect(hits).toHaveLength(1);
  });
  it('times out a hung service instead of hanging the API', async () => {
    const o = await signup('An G'); mode = 'hang';
    const t = Date.now(); const r = await api().get(P(o.orgId, 'workload')).set(auth(o.token));
    expect(r.status).toBe(503); expect(Date.now() - t).toBeLessThan(15000);
  }, 20000);
  it('API stays up when the analytics service is down entirely', async () => {
    const o = await signup('An H'); stub.closeAllConnections(); stub.close();
    const r = await api().get(P(o.orgId, 'workload')).set(auth(o.token));
    expect(r.status).toBe(503);
    expect((await api().get('/health')).status).toBe(200);
  });
});
