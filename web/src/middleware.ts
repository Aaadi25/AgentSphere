import { NextRequest, NextResponse } from 'next/server';

// Protected pages: no session cookie => redirect to login. (The API still enforces auth on every call; this is UX + defence in depth.)
export function middleware(req: NextRequest) {
  if (!req.cookies.get('ws_rt')?.value) {
    const url = req.nextUrl.clone(); url.pathname = '/login'; url.search = `?next=${encodeURIComponent(req.nextUrl.pathname)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}
export const config = { matcher: ['/orgs/:path*', '/admin/:path*', '/invite/:path*'] };
