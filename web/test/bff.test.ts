// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { middleware } from '@/middleware';
import { GET, POST } from '@/app/api/proxy/[...path]/route';
import { refreshOnce } from '@/lib/session';

process.env.API_URL = 'http://api.test';
const ctx = (path: string[]) => ({ params: Promise.resolve({ path }) });
const req = (url: string, init: any = {}, cookies = 'ws_at=AT1; ws_rt=RT1') => new NextRequest(`http://web.test${url}`, { ...init, headers: { cookie: cookies, ...(init.headers ?? {}) } });
const json = (s: number, b: unknown = {}) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });

let f: ReturnType<typeof vi.fn>;
beforeEach(() => { f = vi.fn(); vi.stubGlobal('fetch', f); });
afterEach(() => vi.unstubAllGlobals());

describe('BFF proxy', () => {
  it('attaches the bearer token from the cookie and targets only /api/v1', async () => {
    f.mockResolvedValue(json(200, { ok: 1 }));
    const r = await GET(req('/api/proxy/orgs/o1/projects?x=1'), ctx(['orgs', 'o1', 'projects']));
    expect(r.status).toBe(200);
    expect(f.mock.calls[0]![0]).toBe('http://api.test/api/v1/orgs/o1/projects?x=1');
    expect(f.mock.calls[0]![1].headers.authorization).toBe('Bearer AT1');
  });
  it('rejects traversal / encoded path segments without calling upstream', async () => {
    for (const p of [['..', 'admin'], ['a', '%2e%2e'], ['a\\b'], ['']]) { const r = await GET(req('/api/proxy/x'), ctx(p)); expect(r.status).toBe(404); }
    expect(f).not.toHaveBeenCalled();
  });
  it('blocks cross-site state-changing requests (CSRF)', async () => {
    const r = await POST(req('/api/proxy/x', { method: 'POST', body: '{}', headers: { origin: 'http://evil.test' } }), ctx(['x']));
    expect(r.status).toBe(403); expect(f).not.toHaveBeenCalled();
  });
  it('allows same-origin POST', async () => {
    f.mockResolvedValue(json(201));
    const r = await POST(req('/api/proxy/x', { method: 'POST', body: '{}', headers: { origin: 'http://web.test' } }), ctx(['x']));
    expect(r.status).toBe(201);
  });
  it('refreshes once on 401, retries, and sets new httpOnly cookies', async () => {
    f.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(200, { data: { accessToken: 'AT2', refreshToken: 'RT2', expiresIn: 900 } })).mockResolvedValueOnce(json(200, { ok: 1 }));
    const r = await GET(req('/api/proxy/me', {}, 'ws_at=old; ws_rt=RT-unique-1'), ctx(['me']));
    expect(r.status).toBe(200);
    expect(f.mock.calls[2]![1].headers.authorization).toBe('Bearer AT2');
    const set = r.headers.getSetCookie().join(';'); expect(set).toContain('ws_at=AT2'); expect(set).toMatch(/HttpOnly/i);
    expect(await r.text()).not.toContain('RT2'); // tokens never appear in the response body
  });
  it('clears the session when refresh fails', async () => {
    f.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(401));
    const r = await GET(req('/api/proxy/me', {}, 'ws_at=old; ws_rt=RT-unique-2'), ctx(['me']));
    expect(r.status).toBe(401); expect(r.headers.getSetCookie().join(';')).toContain('ws_rt=;');
  });
  it('returns 502 when the API is down', async () => {
    f.mockRejectedValue(new Error('ECONNREFUSED'));
    const r = await GET(req('/api/proxy/x'), ctx(['x'])); expect(r.status).toBe(502);
  });
});

describe('single-flight refresh', () => {
  it('concurrent callers share one refresh call', async () => {
    const doRefresh = vi.fn(async () => ({ accessToken: 'a', refreshToken: 'b', expiresIn: 1 }));
    const [x, y, z] = await Promise.all([refreshOnce('same', doRefresh), refreshOnce('same', doRefresh), refreshOnce('same', doRefresh)]);
    expect(doRefresh).toHaveBeenCalledTimes(1); expect(x).toBe(y); expect(y).toBe(z);
  });
});

describe('middleware', () => {
  it('redirects to /login without a session, preserving the target', () => {
    const r = middleware(new NextRequest('http://web.test/orgs/o1/projects'));
    expect(r.status).toBe(307); expect(r.headers.get('location')).toContain('/login?next=%2Forgs%2Fo1%2Fprojects');
  });
  it('passes through with a session cookie', () => {
    const r = middleware(new NextRequest('http://web.test/orgs', { headers: { cookie: 'ws_rt=x' } }));
    expect(r.headers.get('location')).toBeNull();
  });
});
