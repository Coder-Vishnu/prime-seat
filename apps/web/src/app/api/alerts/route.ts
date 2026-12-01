// apps/web/src/app/api/alerts/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { proxyJsonToFastApi } from '@/lib/fastapi';
import {
  getRedisClient,
  redisGet,
  redisSet,
  redisDel,
  redisSMembers,
  redisSAdd,
  redisSRem,
  redisHGetAll,
  redisHSet,
  redisHDel,
} from '@/lib/redis';

export const dynamic = 'force-dynamic';

export interface AlertRecord {
  id: string;
  userId: string;
  showtimeId: string;
  movieTitle: string;
  showtime: string;
  format: string;
  auditoriumName: string;
  row: string;
  seatNumber: number;
  seatKey: string; // e.g. "E9"
  isPrime: boolean;
  dropProbability?: number;
  status: 'ARMED' | 'DROPPED' | 'EXPIRED';
  topic: string;
  createdAt: string;
  triggeredAt?: string;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const showtimeId = searchParams.get('showtimeId');

    if (!userId && !showtimeId) {
      return NextResponse.json(
        { success: false, error: 'Missing userId or showtimeId' },
        { status: 400 }
      );
    }

    const fastApiParams = new URLSearchParams();
    if (userId) fastApiParams.set('userId', userId);
    if (showtimeId) fastApiParams.set('showtimeId', showtimeId);
    const proxied = await proxyJsonToFastApi(`/api/v1/alerts?${fastApiParams.toString()}`);
    if (proxied) {
      return NextResponse.json(proxied.data, { status: proxied.status });
    }

    if (userId) {
      const alertIds = await redisSMembers(`prime-seat:user:${userId}:alerts`);
      const alerts: AlertRecord[] = [];

      for (const id of alertIds) {
        const raw = await redisGet(`prime-seat:alert:${id}`);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as AlertRecord;
            // If showtimeId is also specified, filter by it
            if (!showtimeId || parsed.showtimeId === showtimeId) {
              alerts.push(parsed);
            }
          } catch {}
        }
      }

      return NextResponse.json({ success: true, alerts });
    }

    // Lookup watchers for a specific showtime
    if (showtimeId) {
      const watchersMap = await redisHGetAll(`prime-seat:watchers:${showtimeId}`);
      return NextResponse.json({ success: true, watchers: watchersMap });
    }

    return NextResponse.json({ success: true, alerts: [] });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const proxied = await proxyJsonToFastApi('/api/v1/alerts', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (proxied) {
      return NextResponse.json(proxied.data, { status: proxied.status });
    }

    const alertsToSave: AlertRecord[] = Array.isArray(body) ? body : [body];

    const saved: AlertRecord[] = [];

    for (const item of alertsToSave) {
      if (!item.userId || !item.showtimeId || !item.row || item.seatNumber === undefined) {
        continue;
      }

      const seatKey = `${item.row}${item.seatNumber}`;
      const alertId = item.id || `alert_${item.userId}_${item.showtimeId}_${seatKey}`;

      // Check if seat is already available in Redis snapshot
      let status: 'ARMED' | 'DROPPED' | 'EXPIRED' = item.status || 'ARMED';
      let triggeredAt: string | undefined = item.triggeredAt;
      const wasAlreadyDropped = item.status === 'DROPPED';

      const liveRaw = await redisGet(`prime-seat:seats:${item.showtimeId}`);
      if (liveRaw && !wasAlreadyDropped) {
        try {
          const liveData = typeof liveRaw === 'string' ? JSON.parse(liveRaw) : liveRaw;
          const occKeys: string[] =
            liveData.occupiedSeatKeys || liveData.occupiedKeys || [];
          const isOccupied =
            occKeys.includes(seatKey) || occKeys.includes(`${item.row}-${item.seatNumber}`);
          if (!isOccupied && (liveData.totalSeats || 0) > 0) {
            status = 'DROPPED';
            triggeredAt = new Date().toISOString();
          }
        } catch {}
      }

      const record: AlertRecord = {
        id: alertId,
        userId: item.userId,
        showtimeId: item.showtimeId,
        movieTitle: item.movieTitle || 'Movie',
        showtime: item.showtime || '',
        format: item.format || '',
        auditoriumName: item.auditoriumName || '',
        row: item.row,
        seatNumber: item.seatNumber,
        seatKey,
        isPrime: Boolean(item.isPrime),
        dropProbability: item.dropProbability,
        status,
        topic: item.topic || 'prime-seat-tysons-vishnu',
        createdAt: item.createdAt || new Date().toISOString(),
        triggeredAt,
      };

      // 1. Save alert record
      await redisSet(`prime-seat:alert:${alertId}`, JSON.stringify(record));

      // 2. Add to user's set of alerts
      await redisSAdd(`prime-seat:user:${item.userId}:alerts`, alertId);

      // 3. Register seat watcher in showtime index only if still ARMED
      if (status === 'ARMED') {
        const watchersRaw = await redisGet(`prime-seat:watchers:${item.showtimeId}:${seatKey}`);
        let watchers: string[] = [];
        if (watchersRaw) {
          try {
            watchers = JSON.parse(watchersRaw);
          } catch {}
        }
        if (!watchers.includes(alertId)) {
          watchers.push(alertId);
          await redisSet(
            `prime-seat:watchers:${item.showtimeId}:${seatKey}`,
            JSON.stringify(watchers)
          );
        }

        // Also set in hash map for quick iteration
        await redisHSet(
          `prime-seat:watchers:${item.showtimeId}`,
          seatKey,
          JSON.stringify({ alertId, topic: record.topic, userId: record.userId })
        );
      }

      // If freshly detected as dropped (and wasn't already notified), dispatch instant push notification
      if (status === 'DROPPED' && !wasAlreadyDropped) {
        const checkoutUrl = `https://www.amctheatres.com/showtimes/${record.showtimeId}/seats`;
        try {
          fetch('https://ntfy.sh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: record.topic,
              title: `⚡ AMC Seat Drop: Row ${record.row}${record.seatNumber} Just Opened!`,
              message: `Row ${record.row}, Seat ${record.seatNumber} is OPEN for ${record.movieTitle} (${record.showtime}) in ${record.auditoriumName}! Tap to claim now.`,
              priority: 5,
              tags: ['movie_camera', 'bell', 'tada'],
              click: checkoutUrl,
              actions: [{ action: 'view', label: '🎟️ Book on AMC Now', url: checkoutUrl }],
            }),
          }).catch(() => {});
        } catch {}
      }

      saved.push(record);
    }

    return NextResponse.json({ success: true, count: saved.length, alerts: saved });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json();
    const proxied = await proxyJsonToFastApi('/api/v1/alerts', {
      method: 'DELETE',
      body: JSON.stringify(body),
    });
    if (proxied) {
      return NextResponse.json(proxied.data, { status: proxied.status });
    }

    const { id, userId, showtimeId, row, seatNumber } = body;

    let alertId = id;
    const seatKey = row && seatNumber !== undefined ? `${row}${seatNumber}` : null;

    if (!alertId && userId && showtimeId && seatKey) {
      alertId = `alert_${userId}_${showtimeId}_${seatKey}`;
    }

    if (alertId) {
      const raw = await redisGet(`prime-seat:alert:${alertId}`);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as AlertRecord;
          await redisSRem(`prime-seat:user:${parsed.userId}:alerts`, alertId);
          if (parsed.showtimeId && parsed.seatKey) {
            await redisDel(`prime-seat:watchers:${parsed.showtimeId}:${parsed.seatKey}`);
            await redisHDel(`prime-seat:watchers:${parsed.showtimeId}`, parsed.seatKey);
          }
        } catch {}
      }
      await redisDel(`prime-seat:alert:${alertId}`);
    }

    if (userId && alertId) {
      await redisSRem(`prime-seat:user:${userId}:alerts`, alertId);
    }

    if (showtimeId && seatKey) {
      await redisDel(`prime-seat:watchers:${showtimeId}:${seatKey}`);
      await redisHDel(`prime-seat:watchers:${showtimeId}`, seatKey);
    }

    return NextResponse.json({ success: true, removedId: alertId });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
