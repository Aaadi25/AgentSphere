import { NextRequest, NextResponse } from 'next/server';
import { apiUrl } from '@/lib/env';
import { AT, RT, clearSession, refreshOnce, sameOrigin, setSession } from '@/lib/session';
import { callRefresh } from '@/lib/upstream';

export const dynamic = 'force-dynamic';

// Backend-for-frontend: the browser only talks to this route. It attaches the access token from the httpOnly cookie,
// transparently refreshes it once on 401, and can only reach /api/v1 of the configured API (no open proxy / SSRF).
async function forward(req: NextRequest, path: string[]) {
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Cross-site request blocked' } }, { status: 403 });
  if (path.some((s) => !s || s === '.' || s === '..' || /[\\/?#%]/.test(s))) return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 });
  const url = `${apiUrl()}/api/v1/${path.join('/')}${req.nextUrl.search}`;
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const body = hasBody ? await req.text() : undefined;
  const call = (token?: string) => fetch(url, {
    method: req.method, body, cache: 'no-store', redirect: 'manual',
    headers: { ...(hasBody ? { 'content-type': req.headers.get('content-type') ?? 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(req.headers.get('accept') ? { accept: req.headers.get('accept')! } : {}), ...(req.headers.get('x-request-id') ? { 'x-request-id': req.headers.get('x-request-id')! } : {}) },
  });
  let upstream = await call(req.cookies.get(AT)?.value).catch(() => null);
  let renewed = null as Awaited<ReturnType<typeof callRefresh>>;
  const rt = req.cookies.get(RT)?.value;
  if (upstream?.status === 401 && rt) {
    renewed = await refreshOnce(rt, callRefresh);
    if (renewed) upstream = await call(renewed.accessToken).catch(() => null);
  }
  if (!upstream) return NextResponse.json({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The service is temporarily unavailable' } }, { status: 502 });
  const headers = new Headers();
  for (const h of ['content-type', 'cache-control', 'content-disposition', 'x-request-id']) { const v = upstream.headers.get(h); if (v) headers.set(h, v); }
  const res = new NextResponse(upstream.status === 204 ? null : upstream.body, { status: upstream.status, headers });
  if (renewed) setSession(res, renewed);
  else if (upstream.status === 401 && rt) clearSession(res); // refresh failed: session is over
  return res;
}
type Ctx = { params: Promise<{ path: string[] }> };
const h = async (req: NextRequest, ctx: Ctx) => forward(req, (await ctx.params).path);
export { h as GET, h as POST, h as PATCH, h as PUT, h as DELETE };
