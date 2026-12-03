// apps/web/src/middleware.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  SITE_SESSION_COOKIE,
  constantTimeEqualStrings,
  getSiteAccessPassword,
  verifySessionToken,
} from '@/lib/siteAuth';

const PUBLIC_PATHS = ['/unlock', '/api/unlock', '/manifest.json', '/sw.js', '/favicon.ico'];

export async function middleware(req: NextRequest) {
  const accessPassword = getSiteAccessPassword();
  if (!accessPassword) {
    return NextResponse.next();
  }

  const { pathname, search } = req.nextUrl;

  if (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/icons/') ||
    PUBLIC_PATHS.includes(pathname)
  ) {
    return NextResponse.next();
  }

  // Allow authenticated cron invocations with Bearer CRON_SECRET if configured
  if (pathname === '/api/cron/poll') {
    const cronSecret = process.env.CRON_SECRET?.trim();
    const authHeader = req.headers.get('authorization')?.trim() || '';
    if (cronSecret && authHeader.toLowerCase().startsWith('bearer ')) {
      const provided = authHeader.slice(7).trim();
      if (constantTimeEqualStrings(provided, cronSecret)) {
        return NextResponse.next();
      }
    }
  }

  const token = req.cookies.get(SITE_SESSION_COOKIE)?.value;
  const isValid = await verifySessionToken(token, accessPassword);
  if (isValid) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Valid site password session required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const unlockUrl = req.nextUrl.clone();
  unlockUrl.pathname = '/unlock';
  unlockUrl.search = '';
  const target = `${pathname}${search || ''}`;
  if (target && target !== '/') {
    unlockUrl.searchParams.set('next', target);
  }
  return NextResponse.redirect(unlockUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
