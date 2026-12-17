import type { NextRequest, NextResponse } from 'next/server';

export const AT = 'ws_at'; // access token (15 min)
export const RT = 'ws_rt'; // refresh token (14 days)
const secure = () => process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false';

export interface Tokens { accessToken: string; refreshToken: string; expiresIn: number }

/** Tokens live ONLY in httpOnly cookies: page JavaScript (and therefore XSS) can never read them. */
export function setSession(res: NextResponse, t: Tokens) {
  const base = { httpOnly: true, sameSite: 'lax' as const, secure: secure(), path: '/' };
  res.cookies.set(AT, t.accessToken, { ...base, maxAge: t.expiresIn });
  res.cookies.set(RT, t.refreshToken, { ...base, maxAge: 14 * 86400 });
}
export function clearSession(res: NextResponse) {
  res.cookies.set(AT, '', { path: '/', maxAge: 0 });
  res.cookies.set(RT, '', { path: '/', maxAge: 0 });
}

/** CSRF defence for cookie auth: state-changing requests must come from our own origin. */
export function sameOrigin(req: NextRequest): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const origin = req.headers.get('origin');
  if (!origin) return req.headers.get('sec-fetch-site') !== 'cross-site';
  // Behind a proxy (Render, Caddy) nextUrl.origin can be the container's bind address, so compare against the public host header.
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host;
  try { return new URL(origin).host === host; } catch { return false; }
}

// Concurrent requests with an expired access token must share ONE refresh call. Rotation + reuse detection on the API would
// otherwise treat the second parallel refresh as token theft and revoke the whole session.
const inflight = new Map<string, Promise<Tokens | null>>();
export function refreshOnce(refreshToken: string, doRefresh: (rt: string) => Promise<Tokens | null>): Promise<Tokens | null> {
  let p = inflight.get(refreshToken);
  if (!p) { p = doRefresh(refreshToken).finally(() => setTimeout(() => inflight.delete(refreshToken), 10_000)); inflight.set(refreshToken, p); }
  return p;
}
