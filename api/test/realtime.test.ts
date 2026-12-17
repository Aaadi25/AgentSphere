import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { pool } from '../src/db/pool';
import { addMember, api, auth, mkProject, mkTask, readStream, resetDb, signup, sleep } from './helpers';
import { app } from './helpers';

let base = ''; let server: import('node:http').Server;
beforeAll(async () => { await resetDb(); server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`; });
afterAll(async () => { server.closeAllConnections(); server.close(); await pool.end(); });

describe('server-sent events', () => {
  it('members receive task updates for their org', async () => {
    const o = await signup('RT Org'); const p = await mkProject(o.orgId, o.token); const t = await mkTask(o.orgId, o.token, p.id);
    const stream = readStream(`${base}/orgs/${o.orgId}/events`, auth(o.token), 4000, (x) => x.includes('event: task.updated'));
    await sleep(400);
    await api().patch(`/api/v1/orgs/${o.orgId}/tasks/${t.id}`).set(auth(o.token)).send({ version: 1, title: 'live' });
    const txt = await stream;
    expect(txt).toContain('event: task.updated'); expect(txt).toContain(t.id);
  });
  it("another org's stream never sees this org's events; non-members get 404", async () => {
    const a = await signup('RT A'); const b = await signup('RT B'); const p = await mkProject(a.orgId, a.token); const t = await mkTask(a.orgId, a.token, p.id);
    const bStream = readStream(`${base}/orgs/${b.orgId}/events`, auth(b.token), 1500);
    await sleep(400);
    await api().patch(`/api/v1/orgs/${a.orgId}/tasks/${t.id}`).set(auth(a.token)).send({ version: 1, title: 'secret' });
    expect(await bStream).not.toContain('task.updated');
    const denied = await fetch(`${base}/orgs/${a.orgId}/events`, { headers: auth(b.token) });
    expect(denied.status).toBe(404);
    expect((await fetch(`${base}/orgs/${a.orgId}/events`)).status).toBe(401);
  });
  it("a user's notification event is delivered only to that user", async () => {
    const o = await signup('RT Org 2'); const p = await mkProject(o.orgId, o.token); const m = await addMember(o.orgId, 'member');
    const mine = readStream(`${base}/orgs/${o.orgId}/events`, auth(m.token), 2500, (x) => x.includes('notification.created'));
    const owners = readStream(`${base}/orgs/${o.orgId}/events`, auth(o.token), 1500);
    await sleep(400);
    await mkTask(o.orgId, o.token, p.id, { assigneeId: m.userId });
    expect(await mine).toContain('notification.created');
    expect(await owners).not.toContain('notification.created');
  });
});
