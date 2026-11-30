// apps/web/src/app/api/auth/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { redisGet, redisSet, redisSAdd } from '@/lib/redis';
import { PRESET_ACCOUNTS, UserProfile } from '@/context/UserContext';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const code = searchParams.get('code');

    if (code) {
      const upper = code.trim().toUpperCase();
      if (PRESET_ACCOUNTS[upper]) {
        return NextResponse.json({ success: true, user: PRESET_ACCOUNTS[upper] });
      }
      const mappedId = await redisGet(`prime-seat:auth:code:${upper}`);
      if (mappedId) {
        const stored = await redisGet(`prime-seat:users:${mappedId}`);
        if (stored) {
          return NextResponse.json({ success: true, user: JSON.parse(stored) });
        }
      }
      return NextResponse.json({ success: false, error: 'Code not found' }, { status: 404 });
    }

    if (userId) {
      const stored = await redisGet(`prime-seat:users:${userId}`);
      if (stored) {
        return NextResponse.json({ success: true, user: JSON.parse(stored) });
      }
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json({ success: false, error: 'Missing userId or code' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as UserProfile;
    if (!body || !body.id) {
      return NextResponse.json({ success: false, error: 'Invalid user profile' }, { status: 400 });
    }

    const jsonStr = JSON.stringify(body);
    await redisSet(`prime-seat:users:${body.id}`, jsonStr);
    if (body.activationCode) {
      await redisSet(`prime-seat:auth:code:${body.activationCode.toUpperCase()}`, body.id);
    }
    await redisSAdd('prime-seat:all_users', body.id);

    return NextResponse.json({ success: true, user: body });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
