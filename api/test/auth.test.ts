import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';
import { pool } from '../src/db/pool';
import { api, auth, resetDb, signup } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('signup/login', () => {
  it('creates user + org + owner membership and never returns the hash', async () => {
    const s = await signup();
    const me = await api().get('/api/v1/auth/me').set(auth(s.token));
    expect(me.status).toBe(200);
    expect(me.body.data.memberships[0].role).toBe('owner');
    const raw = await api().post('/api/v1/auth/login').send({ email: s.email, password: 'correct-horse-battery' });
    expect(raw.status).toBe(200);
    expect(JSON.stringify(raw.body)).not.toContain('password_hash');
  });
  it('rejects invalid input with field-level details (400)', async () => {
    const r = await api().post('/api/v1/auth/signup').send({ email: 'nope', password: 'short', name: '', orgName: 'x' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect(r.body.error.details.length).toBeGreaterThanOrEqual(3);
  });
  it('rejects duplicate email (409)', async () => {
    const s = await signup();
    const r = await api().post('/api/v1/auth/signup').send({ email: s.email, password: 'correct-horse-battery', name: 'X', orgName: 'Other Org' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EMAIL_TAKEN');
  });
  it('gives the same error for wrong password and unknown email', async () => {
    const s = await signup();
    const a = await api().post('/api/v1/auth/login').send({ email: s.email, password: 'wrong-password-123' });
    const b = await api().post('/api/v1/auth/login').send({ email: 'ghost@example.com', password: 'wrong-password-123' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });
});

describe('tokens', () => {
  it('rejects missing, garbage, expired and wrongly-signed access tokens', async () => {
    const s = await signup();
    expect((await api().get('/api/v1/auth/me')).status).toBe(401);
    expect((await api().get('/api/v1/auth/me').set(auth('garbage'))).status).toBe(401);
    const expired = jwt.sign({ sid: 'x' }, process.env.JWT_ACCESS_SECRET!, { subject: s.userId, expiresIn: -10 });
    expect((await api().get('/api/v1/auth/me').set(auth(expired))).status).toBe(401);
    const forged = jwt.sign({ sid: 'x' }, 'a_different_secret_a_different_secret_1', { subject: s.userId });
    expect((await api().get('/api/v1/auth/me').set(auth(forged))).status).toBe(401);
    const none = Buffer.from('{"alg":"none"}').toString('base64url') + '.' + Buffer.from(`{"sub":"${s.userId}"}`).toString('base64url') + '.';
    expect((await api().get('/api/v1/auth/me').set(auth(none))).status).toBe(401);
  });
  it('rotates refresh tokens; reusing an old one revokes the whole family', async () => {
    const s = await signup();
    const r1 = await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refresh });
    expect(r1.status).toBe(200);
    expect(r1.body.data.refreshToken).not.toBe(s.refresh);
    const reuse = await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refresh });
    expect(reuse.status).toBe(401); expect(reuse.body.error.code).toBe('TOKEN_REUSE_DETECTED');
    // the legitimately-rotated token is now dead too (family revoked)
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: r1.body.data.refreshToken })).status).toBe(401);
  });
  it('two concurrent refreshes with the same token: exactly one succeeds', async () => {
    const s = await signup();
    const send = () => api().post('/api/v1/auth/refresh').send({ refreshToken: s.refresh });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
  });
  it('logout revokes the refresh token', async () => {
    const s = await signup();
    expect((await api().post('/api/v1/auth/logout').send({ refreshToken: s.refresh })).status).toBe(204);
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refresh })).status).toBe(401);
  });
});
