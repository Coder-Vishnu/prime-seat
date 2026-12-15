// apps/web/src/app/api/alerts/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { proxyJsonToFastApi } from '@/lib/fastapi';
import {
  buildNtfyAlertPayload,
  findConsecutiveSeatGroups,
  LayoutSeatHint,
} from '@/lib/ntfy';
import { getShowtimes } from '@/data/showtimes';
import { getAuditoriumLayout } from '@/data/auditoriums';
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
export const maxDuration = 15;

export type AlertMode = 'ANY_SEAT' | 'CONSECUTIVE_GROUP';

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
  alertMode?: AlertMode;
  minGroupSize?: number;
  groupId?: string;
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

    // Pre-build candidate records and live availability flags so CONSECUTIVE_GROUP
    // alerts can be evaluated collectively before marking DROPPED or dispatching ntfy.
    interface CandidateEntry {
      record: AlertRecord;
      wasAlreadyDropped: boolean;
      liveOpen: boolean;
      layoutSeats?: LayoutSeatHint[];
    }

    const candidates: CandidateEntry[] = [];
    const consecutiveGroups = new Map<string, CandidateEntry[]>();

    for (const item of validItems) {
      const seatKey = `${item.row}${item.seatNumber}`;
      const alertId = item.id || `alert_${item.userId}_${item.showtimeId}_${seatKey}`;

      let status: 'ARMED' | 'DROPPED' | 'EXPIRED' = item.status || 'ARMED';
      let triggeredAt: string | undefined = item.triggeredAt;
      const wasAlreadyDropped = item.status === 'DROPPED';

      const alertMode: AlertMode =
        item.alertMode === 'CONSECUTIVE_GROUP' ? 'CONSECUTIVE_GROUP' : 'ANY_SEAT';
      const minGroupSize =
        alertMode === 'CONSECUTIVE_GROUP'
          ? Math.max(2, Math.floor(Number(item.minGroupSize) || 2))
          : item.minGroupSize;

      const stFallback = getShowtimes().find((s) => s.id === item.showtimeId);
      const liveData = liveDataMap.get(item.showtimeId);
      let liveOpen = false;
      if (liveData && !wasAlreadyDropped) {
        const occKeys: string[] = liveData.occupiedSeatKeys || liveData.occupiedKeys || [];
        const isOccupied =
          occKeys.includes(seatKey) || occKeys.includes(`${item.row}-${item.seatNumber}`);
        if (!isOccupied && (liveData.totalSeats || 0) > 0) {
          liveOpen = true;
          if (alertMode === 'ANY_SEAT') {
            status = 'DROPPED';
            triggeredAt = new Date().toISOString();
          }
        }
      }

      const layoutSeats: LayoutSeatHint[] | undefined = Array.isArray(liveData?.seats) && liveData.seats.length > 0
        ? liveData.seats
        : stFallback?.auditoriumId
          ? getAuditoriumLayout(stFallback.auditoriumId).seats
          : undefined;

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
        topic: item.topic || process.env.NTFY_TOPIC || 'prime-seat-alerts',
        alertMode,
        ...(minGroupSize !== undefined ? { minGroupSize } : {}),
        ...(item.groupId ? { groupId: item.groupId } : {}),
        createdAt: item.createdAt || new Date().toISOString(),
        triggeredAt,
      };

      const entry: CandidateEntry = { record, wasAlreadyDropped, liveOpen, layoutSeats };
      candidates.push(entry);

      if (alertMode === 'CONSECUTIVE_GROUP' && !wasAlreadyDropped) {
        const grpKey = `${record.userId}::${record.showtimeId}::${record.groupId || 'default'}`;
        const list = consecutiveGroups.get(grpKey) || [];
        list.push(entry);
        consecutiveGroups.set(grpKey, list);
      }
    }

    // Evaluate CONSECUTIVE_GROUP batches against minGroupSize and physical layout
    for (const entries of consecutiveGroups.values()) {
      const openEntries = entries.filter((e) => e.liveOpen);
      if (openEntries.length === 0) continue;
      const minSize = Math.max(2, ...entries.map((e) => e.record.minGroupSize || 2));
      const layoutSeats = entries.find((e) => e.layoutSeats)?.layoutSeats;
      const runs = findConsecutiveSeatGroups(
        openEntries.map((e) => e.record.seatKey),
        minSize,
        layoutSeats
      );
      if (runs.length > 0) {
        const matchedKeys = new Set(runs.flat());
        const nowIso = new Date().toISOString();
        for (const e of openEntries) {
          if (matchedKeys.has(e.record.seatKey)) {
            e.record.status = 'DROPPED';
            e.record.triggeredAt = nowIso;
          }
        }
      }
    }

    for (const { record, wasAlreadyDropped } of candidates) {
      saved.push(record);
      const userIds = userAlertsMap.get(record.userId) || [];
      userIds.push(record.id);
      userAlertsMap.set(record.userId, userIds);

      pipelineCmds.push(['SET', `prime-seat:alert:${record.id}`, JSON.stringify(record)]);
      if (record.status === 'ARMED') {
        pipelineCmds.push([
          'SET',
          `prime-seat:watchers:${record.showtimeId}:${record.seatKey}`,
          JSON.stringify([record.id]),
        ]);
        pipelineCmds.push([
          'HSET',
          `prime-seat:watchers:${record.showtimeId}`,
          record.seatKey,
          JSON.stringify({
            alertId: record.id,
            topic: record.topic,
            userId: record.userId,
            alertMode: record.alertMode || 'ANY_SEAT',
            ...(record.minGroupSize !== undefined ? { minGroupSize: record.minGroupSize } : {}),
            ...(record.groupId ? { groupId: record.groupId } : {}),
          }),
        ]);
      }

      if (record.status === 'DROPPED' && !wasAlreadyDropped) {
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
              JSON.stringify({
                alertId: record.id,
                topic: record.topic,
                userId: record.userId,
                alertMode: record.alertMode || 'ANY_SEAT',
                ...(record.minGroupSize !== undefined ? { minGroupSize: record.minGroupSize } : {}),
                ...(record.groupId ? { groupId: record.groupId } : {}),
              })
            );
          }
        })
      );
    }

    // Dispatch instant consolidated notifications for any seats already open
    const groupedDrops = new Map<string, AlertRecord[]>();
    for (const record of newlyDropped) {
      const mode = record.alertMode || 'ANY_SEAT';
      const minSize = record.minGroupSize || 2;
      const bucket = `${record.topic}::${record.showtimeId}::${mode}::${minSize}`;
      const arr = groupedDrops.get(bucket) || [];
      arr.push(record);
      groupedDrops.set(bucket, arr);
    }

    for (const records of groupedDrops.values()) {
      const first = records[0];
      const liveData = liveDataMap.get(first.showtimeId);
      const stFallback = getShowtimes().find((s) => s.id === first.showtimeId);
      const layoutSeats: LayoutSeatHint[] | undefined =
        Array.isArray(liveData?.seats) && liveData.seats.length > 0
          ? liveData.seats
          : stFallback?.auditoriumId
            ? getAuditoriumLayout(stFallback.auditoriumId).seats
            : undefined;
      const payload = buildNtfyAlertPayload({
        topic: first.topic,
        showtimeId: first.showtimeId,
        movieTitle: first.movieTitle,
        showDate: first.showDate,
        showTime: first.showtime,
        theatreName: first.theatreName,
        auditoriumName: first.auditoriumName,
        seatKeys: records.map((r) => r.seatKey),
        alertMode: first.alertMode,
        minGroupSize: first.minGroupSize,
        layoutSeats,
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

    const rawItems: Array<{
      id?: string;
      userId?: string;
      showtimeId?: string;
      row?: string;
      seatNumber?: number;
    }> = Array.isArray(body?.items)
      ? body.items
      : Array.isArray(body)
        ? body
        : [body];

    const targets = rawItems
      .map((item) => {
        const seatKey =
          item?.row && item?.seatNumber !== undefined ? `${item.row}${item.seatNumber}` : null;
        let alertId = item?.id;
        if (!alertId && item?.userId && item?.showtimeId && seatKey) {
          alertId = `alert_${item.userId}_${item.showtimeId}_${seatKey}`;
        }
        return {
          alertId,
          userId: item?.userId,
          showtimeId: item?.showtimeId,
          seatKey,
        };
      })
      .filter((t) => Boolean(t.alertId || (t.showtimeId && t.seatKey)));

    if (targets.length === 0) {
      return NextResponse.json({ success: true, removedCount: 0, removedId: undefined });
    }

    const alertIds = Array.from(
      new Set(targets.map((t) => t.alertId).filter((v): v is string => Boolean(v)))
    );

    // Fetch existing alert records in bulk so we disarm every user & watcher key reliably
    let existingRawList: (string | null)[] = [];
    if (alertIds.length > 0) {
      let pipedRead: any = null;
      if (alertIds.length > 1 && typeof redisPipeline === 'function') {
        const resPipe = await redisPipeline([['MGET', ...alertIds.map((id) => `prime-seat:alert:${id}`)]]);
        if (resPipe && resPipe[0] && Array.isArray(resPipe[0].result)) {
          pipedRead = resPipe[0].result;
        }
      }
      existingRawList =
        pipedRead ?? (await Promise.all(alertIds.map((id) => redisGet(`prime-seat:alert:${id}`))));
    }

    const cleanupCmds: (string | number)[][] = [];
    const fallbackOps: Array<{
      alertId?: string;
      userIds: string[];
      showtimeSeats: Array<{ showtimeId: string; seatKey: string }>;
    }> = [];

    const existingMap = new Map<string, AlertRecord>();
    alertIds.forEach((aid, idx) => {
      const raw = existingRawList[idx];
      if (!raw) return;
      try {
        existingMap.set(aid, JSON.parse(raw) as AlertRecord);
      } catch {}
    });

    for (const t of targets) {
      const parsed = t.alertId ? existingMap.get(t.alertId) : undefined;
      const userIdsToClear = new Set<string>();
      const seatsToClear: Array<{ showtimeId: string; seatKey: string }> = [];

      if (parsed?.userId) userIdsToClear.add(parsed.userId);
      if (t.userId) userIdsToClear.add(t.userId);

      if (parsed?.showtimeId && parsed?.seatKey) {
        seatsToClear.push({ showtimeId: parsed.showtimeId, seatKey: parsed.seatKey });
      }
      if (
        t.showtimeId &&
        t.seatKey &&
        (!parsed || parsed.showtimeId !== t.showtimeId || parsed.seatKey !== t.seatKey)
      ) {
        seatsToClear.push({ showtimeId: t.showtimeId, seatKey: t.seatKey });
      }

      if (t.alertId) {
        for (const uid of userIdsToClear) {
          cleanupCmds.push(['SREM', `prime-seat:user:${uid}:alerts`, t.alertId]);
        }
        cleanupCmds.push(['DEL', `prime-seat:alert:${t.alertId}`]);
      }
      for (const s of seatsToClear) {
        cleanupCmds.push(['DEL', `prime-seat:watchers:${s.showtimeId}:${s.seatKey}`]);
        cleanupCmds.push(['HDEL', `prime-seat:watchers:${s.showtimeId}`, s.seatKey]);
      }

      fallbackOps.push({
        alertId: t.alertId,
        userIds: Array.from(userIdsToClear),
        showtimeSeats: seatsToClear,
      });
    }

    const pipeRes =
      cleanupCmds.length > 0 && typeof redisPipeline === 'function'
        ? await redisPipeline(cleanupCmds)
        : null;

    if (!pipeRes) {
      await Promise.all(
        fallbackOps.map(async (op) => {
          if (op.alertId) {
            await Promise.all(
              op.userIds.map((uid) => redisSRem(`prime-seat:user:${uid}:alerts`, op.alertId!))
            );
            await redisDel(`prime-seat:alert:${op.alertId}`);
          }
          await Promise.all(
            op.showtimeSeats.map(async (s) => {
              await redisDel(`prime-seat:watchers:${s.showtimeId}:${s.seatKey}`);
              await redisHDel(`prime-seat:watchers:${s.showtimeId}`, s.seatKey);
            })
          );
        })
      );
    }

    return NextResponse.json({
      success: true,
      removedCount: targets.length,
      removedId: targets[0]?.alertId,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
