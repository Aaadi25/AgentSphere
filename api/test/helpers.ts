import request from 'supertest';
import { createApp } from '../src/app';
import { pool } from '../src/db/pool';
import { migrate } from '../src/db/migrate';

export const app = createApp();
export const api = () => request(app);
export async function resetDb() {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate();
}
let n = 0;
export async function signup(orgName = 'Acme') {
  const email = `user${Date.now()}${n++}@example.com`;
  const r = await api().post('/api/v1/auth/signup').send({ email, password: 'correct-horse-battery', name: 'Test User', orgName });
  return { email, orgId: r.body.data.organization.id as string, token: r.body.data.accessToken as string, userId: r.body.data.user.id as string, refresh: r.body.data.refreshToken as string };
}
/** Add a user to an org with a role directly in the DB (the invitation flow is a later slice). */
export async function addMember(orgId: string, role: string) {
  const email = `m${Date.now()}${n++}@example.com`;
  const u = (await pool.query(`INSERT INTO users(email,name,password_hash) VALUES ($1,'M','x') RETURNING id`, [email])).rows[0];
  await pool.query('INSERT INTO memberships(org_id,user_id,role) VALUES ($1,$2,$3)', [orgId, u.id, role]);
  const jwt = (await import('jsonwebtoken')).default;
  const token = jwt.sign({ sid: 's', adm: false }, process.env.JWT_ACCESS_SECRET!, { subject: u.id, expiresIn: 600 });
  return { userId: u.id as string, token };
}
export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
export async function mkProject(orgId: string, token: string, key = 'WS') {
  return (await api().post(`/api/v1/orgs/${orgId}/projects`).set(auth(token)).send({ key, name: 'Project' })).body.data;
}
export async function mkTask(orgId: string, token: string, projectId: string, extra: object = {}) {
  return (await api().post(`/api/v1/orgs/${orgId}/tasks`).set(auth(token)).send({ projectId, title: 'Task', ...extra })).body.data;
}

export async function readStream(url: string, headers: Record<string, string>, ms: number, until?: (txt: string) => boolean) {
  const ac = new AbortController(); let txt = '';
  const res = await fetch(url, { headers, signal: ac.signal });
  const reader = res.body!.getReader(); const dec = new TextDecoder();
  const timer = setTimeout(() => ac.abort(), ms);
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; txt += dec.decode(value); if (until?.(txt)) break; } } catch { /* aborted */ }
  clearTimeout(timer); ac.abort(); return txt;
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(fn: () => Promise<T | undefined | false>, ms = 6000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v as T; if (Date.now() > end) throw new Error('timeout waiting for condition'); await sleep(50); }
}
