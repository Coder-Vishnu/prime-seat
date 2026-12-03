// apps/web/src/app/api/unlock/route.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_TTL_SECONDS,
  SITE_SESSION_COOKIE,
  constantTimeEqualStrings,
  createSessionToken,
  getSiteAccessPassword,
} from '@/lib/siteAuth';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const configuredPassword = getSiteAccessPassword();
  if (!configuredPassword) {
    return NextResponse.json({ success: true, lockEnabled: false });
  }

  try {
    const body = await req.json().catch(() => null);
    const submitted = typeof body?.password === 'string' ? body.password : '';

    if (!submitted || !constantTimeEqualStrings(submitted, configuredPassword)) {
      return NextResponse.json(
        { success: false, error: 'Incorrect access password.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const token = await createSessionToken(configuredPassword);
    const res = NextResponse.json(
      { success: true, lockEnabled: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
    res.cookies.set(SITE_SESSION_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_SECONDS,
    });
    return res;
  } catch {
    return NextResponse.json(
      { success: false, error: 'Invalid unlock request.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  res.cookies.set(SITE_SESSION_COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return res;
}
