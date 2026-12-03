// apps/web/src/app/api/alerts/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { proxyJsonToFastApi } from '@/lib/fastapi';
import { buildNtfyAlertPayload } from '@/lib/ntfy';
import { getShowtimes } from '@/data/showtimes';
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
  redisPipeline,
} from '@/lib/redis';

export const dynamic = 'force-dynamic';

export interface AlertRecord {
  id: string;
  userId: string;
  showtimeId: string;
  movieTitle: string;
  showDate?: string;
  showtime: string;
  format: string;
  theatreName?: string;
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

      if (alertIds.length > 0) {
        let rawList: (string | null)[] | null = null;
        if (typeof redisPipeline === 'function') {
          const piped = await redisPipeline([['MGET', ...alertIds.map((id) => `prime-seat:alert:${id}`)]]);
          if (piped && piped[0] && Array.isArray(piped[0].result)) {
            rawList = piped[0].result;
          }
        }
        if (!rawList) {
          rawList = await Promise.all(alertIds.map((id) => redisGet(`prime-seat:alert:${id}`)));
        }

        for (const raw of rawList) {
          if (!raw) continue;
          try {
            const parsed = JSON.parse(raw) as AlertRecord;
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
    const validItems = alertsToSave.filter(
      (item) => item && item.userId && item.showtimeId && item.row && item.seatNumber !== undefined
    );

    if (validItems.length === 0) {
      return NextResponse.json({ success: true, count: 0, alerts: [] });
    }

    // Fetch live seat snapshot at most once per showtimeId (instead of N times for a 74-seat watchlist)
    const uniqueShowtimes = Array.from(new Set(validItems.map((i) => i.showtimeId)));
    const liveDataMap = new Map<string, any>();
    await Promise.all(
      uniqueShowtimes.map(async (sid) => {
        const liveRaw = await redisGet(`prime-seat:seats:${sid}`);
        if (liveRaw) {
          try {
            liveDataMap.set(sid, typeof liveRaw === 'string' ? JSON.parse(liveRaw) : liveRaw);
          } catch {}
        }
      })
    );

    const saved: AlertRecord[] = [];
    const pipelineCmds: (string | number)[][] = [];
    const userAlertsMap = new Map<string, string[]>();
    const newlyDropped: AlertRecord[] = [];

    for (const item of validItems) {
      const seatKey = `${item.row}${item.seatNumber}`;
      const alertId = item.id || `alert_${item.userId}_${item.showtimeId}_${seatKey}`;

      let status: 'ARMED' | 'DROPPED' | 'EXPIRED' = item.status || 'ARMED';
      let triggeredAt: string | undefined = item.triggeredAt;
      const wasAlreadyDropped = item.status === 'DROPPED';

      const liveData = liveDataMap.get(item.showtimeId);
      if (liveData && !wasAlreadyDropped) {
        const occKeys: string[] = liveData.occupiedSeatKeys || liveData.occupiedKeys || [];
        const isOccupied =
          occKeys.includes(seatKey) || occKeys.includes(`${item.row}-${item.seatNumber}`);
        if (!isOccupied && (liveData.totalSeats || 0) > 0) {
          status = 'DROPPED';
          triggeredAt = new Date().toISOString();
        }
      }

      const stFallback = getShowtimes().find((s) => s.id === item.showtimeId);
      const record: AlertRecord = {
        id: alertId,
        userId: item.userId,
        showtimeId: item.showtimeId,
        movieTitle: item.movieTitle || 'Movie',
        showDate: item.showDate || stFallback?.date || '',
        showtime: item.showtime || stFallback?.time || '',
        format: item.format || stFallback?.format || '',
        theatreName: item.theatreName || 'AMC Tysons Corner 16',
        auditoriumName: item.auditoriumName || stFallback?.auditoriumName || '',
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

      saved.push(record);
      const userIds = userAlertsMap.get(item.userId) || [];
      userIds.push(alertId);
      userAlertsMap.set(item.userId, userIds);

      pipelineCmds.push(['SET', `prime-seat:alert:${alertId}`, JSON.stringify(record)]);
      if (status === 'ARMED') {
        pipelineCmds.push([
          'SET',
          `prime-seat:watchers:${item.showtimeId}:${seatKey}`,
          JSON.stringify([alertId]),
        ]);
        pipelineCmds.push([
          'HSET',
          `prime-seat:watchers:${item.showtimeId}`,
          seatKey,
          JSON.stringify({ alertId, topic: record.topic, userId: record.userId }),
        ]);
      }

      if (status === 'DROPPED' && !wasAlreadyDropped) {
        newlyDropped.push(record);
      }
    }

    userAlertsMap.forEach((ids, uid) => {
      pipelineCmds.push(['SADD', `prime-seat:user:${uid}:alerts`, ...ids]);
    });

    // Execute as a single Upstash HTTP pipeline when available (avoids Vercel 10s timeout on multi-seat watchlists)
    const pipeResult =
      typeof redisPipeline === 'function' ? await redisPipeline(pipelineCmds) : null;

    if (!pipeResult) {
      await Promise.all(
        saved.map(async (record) => {
          await redisSet(`prime-seat:alert:${record.id}`, JSON.stringify(record));
          await redisSAdd(`prime-seat:user:${record.userId}:alerts`, record.id);
          if (record.status === 'ARMED') {
            const watchersRaw = await redisGet(`prime-seat:watchers:${record.showtimeId}:${record.seatKey}`);
            let watchers: string[] = [];
            if (watchersRaw) {
              try {
                watchers = JSON.parse(watchersRaw);
              } catch {}
            }
            if (!watchers.includes(record.id)) {
              watchers.push(record.id);
              await redisSet(
                `prime-seat:watchers:${record.showtimeId}:${record.seatKey}`,
                JSON.stringify(watchers)
              );
            }
            await redisHSet(
              `prime-seat:watchers:${record.showtimeId}`,
              record.seatKey,
              JSON.stringify({ alertId: record.id, topic: record.topic, userId: record.userId })
            );
          }
        })
      );
    }

    // Dispatch instant consolidated notifications for any seats already open
    const groupedDrops = new Map<string, AlertRecord[]>();
    for (const record of newlyDropped) {
      const bucket = `${record.topic}::${record.showtimeId}`;
      const arr = groupedDrops.get(bucket) || [];
      arr.push(record);
      groupedDrops.set(bucket, arr);
    }

    for (const records of groupedDrops.values()) {
      const first = records[0];
      const payload = buildNtfyAlertPayload({
        topic: first.topic,
        showtimeId: first.showtimeId,
        movieTitle: first.movieTitle,
        showDate: first.showDate,
        showTime: first.showtime,
        theatreName: first.theatreName,
        auditoriumName: first.auditoriumName,
        seatKeys: records.map((r) => r.seatKey),
      });
      try {
        fetch('https://ntfy.sh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).catch(() => {});
      } catch {}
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
