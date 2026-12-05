// apps/web/tests/SiteAuth.test.ts
import { describe, it, expect, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  SITE_SESSION_COOKIE,
  createSessionToken,
  sanitizeRedirectPath,
  verifySessionToken,
} from '../src/lib/siteAuth';
import { middleware } from '../src/middleware';
import { POST as unlockPost, DELETE as unlockDelete } from '../src/app/api/unlock/route';

describe('Site Access Password Gate & Middleware Security', () => {
  const originalPassword = process.env.SITE_ACCESS_PASSWORD;
  const originalCronSecret = process.env.CRON_SECRET;

  afterEach(() => {
    if (originalPassword === undefined) delete process.env.SITE_ACCESS_PASSWORD;
    else process.env.SITE_ACCESS_PASSWORD = originalPassword;

    if (originalCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = originalCronSecret;
  });

  it('creates, verifies, and rejects tampered/expired HMAC session tokens', async () => {
    const now = 1_796_270_000_000;
    const token = await createSessionToken('my-strong-pass', now, 3600);

    expect(await verifySessionToken(token, 'my-strong-pass', now + 1000)).toBe(true);
    expect(await verifySessionToken(token, 'rotated-pass', now + 1000)).toBe(false);
    expect(await verifySessionToken(token, 'my-strong-pass', now + 3601 * 1000)).toBe(false);

    const tampered = `${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`;
    expect(await verifySessionToken(tampered, 'my-strong-pass', now + 1000)).toBe(false);

    expect(sanitizeRedirectPath('/foo?a=1')).toBe('/foo?a=1');
    expect(sanitizeRedirectPath('//evil.com')).toBe('/');
    expect(sanitizeRedirectPath('https://evil.com')).toBe('/');
  });

  it('bypasses gate when SITE_ACCESS_PASSWORD is not configured', async () => {
    delete process.env.SITE_ACCESS_PASSWORD;
    const req = new NextRequest('https://prime-seat.vercel.app/api/alerts?userId=usr_patron_prime');
    const res = await middleware(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it('blocks unauthenticated API and page traffic when SITE_ACCESS_PASSWORD is set', async () => {
    process.env.SITE_ACCESS_PASSWORD = 'doomsday-secret-pass';

    // Unauthenticated page -> redirects to /unlock
    const pageReq = new NextRequest('https://prime-seat.vercel.app/');
    const pageRes = await middleware(pageReq);
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get('location')).toContain('/unlock');

    // Unauthenticated API -> 401 JSON
    const apiReq = new NextRequest('https://prime-seat.vercel.app/api/alerts?userId=usr_patron_prime');
    const apiRes = await middleware(apiReq);
    expect(apiRes.status).toBe(401);

    // Public unlock page stays accessible
    const unlockReq = new NextRequest('https://prime-seat.vercel.app/unlock');
    const unlockRes = await middleware(unlockReq);
    expect(unlockRes.status).toBe(200);
  });

  it('issues HttpOnly cookie on POST /api/unlock and allows authenticated requests through middleware', async () => {
    process.env.SITE_ACCESS_PASSWORD = 'doomsday-secret-pass';

    // Wrong password -> 401
    const badRes = await unlockPost(
      new NextRequest('https://prime-seat.vercel.app/api/unlock', {
        method: 'POST',
        body: JSON.stringify({ password: 'wrong' }),
      })
    );
    expect(badRes.status).toBe(401);

    // Correct password -> 200 with HttpOnly session cookie
    const goodRes = await unlockPost(
      new NextRequest('https://prime-seat.vercel.app/api/unlock', {
        method: 'POST',
        body: JSON.stringify({ password: 'doomsday-secret-pass' }),
      })
    );
    expect(goodRes.status).toBe(200);
    const issuedCookie = goodRes.cookies.get(SITE_SESSION_COOKIE);
    expect(issuedCookie?.value).toBeTruthy();
    expect(issuedCookie?.httpOnly).toBe(true);

    // Valid session cookie passes middleware on protected API & page routes
    const authedApiReq = new NextRequest(
      'https://prime-seat.vercel.app/api/alerts?userId=usr_patron_prime',
      {
        headers: { cookie: `${SITE_SESSION_COOKIE}=${issuedCookie!.value}` },
      }
    );
    const authedApiRes = await middleware(authedApiReq);
    expect(authedApiRes.status).toBe(200);

    // Logout clears cookie
    const logoutRes = await unlockDelete();
    expect(logoutRes.cookies.get(SITE_SESSION_COOKIE)?.value).toBe('');
  });

  it('allows cron endpoint with Bearer CRON_SECRET when site lock is enabled', async () => {
    process.env.SITE_ACCESS_PASSWORD = 'doomsday-secret-pass';
    process.env.CRON_SECRET = 'cron-token-999';

    const unauthCron = await middleware(new NextRequest('https://prime-seat.vercel.app/api/cron/poll'));
    expect(unauthCron.status).toBe(401);

    const authedCron = await middleware(
      new NextRequest('https://prime-seat.vercel.app/api/cron/poll', {
        headers: { authorization: 'Bearer cron-token-999' },
      })
    );
    expect(authedCron.status).toBe(200);
  });
});
