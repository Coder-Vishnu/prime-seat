// apps/web/src/app/api/cron/poll/route.ts
import { NextResponse } from 'next/server';
import { TYSONS_THEATRE } from '@/data/theatres';
import { getShowtimes, getMovies } from '@/data/showtimes';
import { getAuditoriumLayout } from '@/data/auditoriums';
import { redisGet, redisSet, redisHGetAll } from '@/lib/redis';
import {
  buildNtfyAlertPayload,
  findConsecutiveSeatGroups,
  LayoutSeatHint,
} from '@/lib/ntfy';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 15;

// In-memory alert suppression map: key -> timestamp of last dispatch (30 min cooldown per showtime/seat)
const dispatchCooldownMap = new Map<string, number>();
const COOLDOWN_MS = 30 * 60 * 1000;

interface PollResult {
  timestamp: string;
  theatre: string;
  source: string;
  scannedShowtimes: number;
  plfShowtimesFound: number;
  activeWatchersFound: number;
  dispatches: Array<{
    movieTitle: string;
    showtime: string;
    auditorium: string;
    seatKey: string;
    topic: string;
    ntfyId?: string;
  }>;
}

export async function GET(request: Request) {
  return handlePoll(request);
}

export async function POST(request: Request) {
  return handlePoll(request);
}

async function handlePoll(request: Request): Promise<NextResponse> {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const vendorKey = process.env.AMC_VENDOR_KEY;

  let scannedShowtimes = 0;
  let plfShowtimes = 0;
  let activeWatchersFound = 0;
  const dispatches: PollResult['dispatches'] = [];
  let source = 'CACHED_SCHEDULE';

  try {
    const showtimesList = getShowtimes({ theatreId: 'amc-tysons-16' });
    const moviesList = getMovies();
    const moviesMap = new Map(moviesList.map((m) => [m.id, m]));

    scannedShowtimes = showtimesList.length;

    const plfList = showtimesList.filter((st) =>
      ['DOLBY_CINEMA', 'IMAX_LASER', '4DX', 'REALD_3D'].includes(st.format)
    );
    plfShowtimes = plfList.length;

    // Fetch all PLF showtime watcher maps in parallel (1 RTT instead of N sequential calls)
    const watcherMaps = await Promise.all(
      plfList.map((st) =>
        redisHGetAll(`prime-seat:watchers:${st.id}`).catch(() => ({} as Record<string, string>))
      )
    );

    const activeShowtimes = plfList
      .map((st, idx) => ({ st, watchersMap: watcherMaps[idx] || {} }))
      .filter(({ watchersMap }) => Object.keys(watchersMap).length > 0);

    // Only probe AMC live API when there are actually armed watchers to evaluate
    if (vendorKey && activeShowtimes.length > 0) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2000);
        const amcRes = await fetch(
          `https://api.amctheatres.com/v2/theatres/1201/showtimes/${dateStr}`,
          {
            headers: {
              Accept: 'application/json',
              'X-AMC-Vendor-Key': vendorKey,
            },
            signal: controller.signal,
          }
        );
        clearTimeout(timeout);

        if (amcRes.ok) {
          const amcJson = await amcRes.json();
          if (Array.isArray(amcJson?.movies) && amcJson.movies.length > 0) {
            source = 'AMC_LIVE_API';
          }
        }
      } catch {
        // Fall back gracefully to high-fidelity normalized schedule
      }
    }

    // 2. Scan showtimes ONLY for actively watched seats registered by users in Redis.
    // NEVER broadcast unprompted alerts for unwatched movies/showtimes!
    for (const { st, watchersMap } of activeShowtimes) {
      const watchedSeatKeys = Object.keys(watchersMap);
      activeWatchersFound += watchedSeatKeys.length;

      // Fetch live seat snapshot from Redis
      let liveData: any = null;
      try {
        const liveRaw = await redisGet(`prime-seat:seats:${st.id}`);
        if (liveRaw) {
          liveData = typeof liveRaw === 'string' ? JSON.parse(liveRaw) : liveRaw;
        }
      } catch {}

      if (!liveData) continue;

      const occKeys: string[] = liveData.occupiedSeatKeys || liveData.occupiedKeys || [];
      const availKeys: string[] = liveData.availableSeatKeys || liveData.availableKeys || [];

      const layout = getAuditoriumLayout(st.auditoriumId);
      const movie = moviesMap.get(st.movieId);
      const movieTitle = movie?.title || liveData.movieTitle || 'Featured Film';

      const topicOpenSeats = new Map<string, string[]>();
      const layoutSeats: LayoutSeatHint[] =
        Array.isArray(liveData.seats) && liveData.seats.length > 0 ? liveData.seats : layout.seats;

      interface ConsecutiveWatcherCandidate {
        seatKey: string;
        alertId?: string;
        topic: string;
        minGroupSize: number;
      }
      const consecutiveBuckets = new Map<string, ConsecutiveWatcherCandidate[]>();

      for (const seatKey of watchedSeatKeys) {
        // Check if this watched seat is currently available
        const isOccupied = occKeys.includes(seatKey) || occKeys.includes(`${seatKey[0]}-${seatKey.slice(1)}`);
        const isAvailable = availKeys.length > 0
          ? (availKeys.includes(seatKey) || availKeys.includes(`${seatKey[0]}-${seatKey.slice(1)}`))
          : !isOccupied;

        if (!isAvailable) continue;

        // Parse watcher record
        let watcherInfo: {
          alertId?: string;
          topic?: string;
          userId?: string;
          alertMode?: string;
          minGroupSize?: number;
          groupId?: string;
        } = {};
        try {
          watcherInfo = JSON.parse(watchersMap[seatKey]);
        } catch {
          watcherInfo = {};
        }

        const targetTopic = watcherInfo.topic || process.env.NTFY_TOPIC || 'prime-seat-alerts';

        let parsedAlert: any = null;
        if (watcherInfo.alertId) {
          try {
            const alertRaw = await redisGet(`prime-seat:alert:${watcherInfo.alertId}`);
            if (alertRaw) parsedAlert = JSON.parse(alertRaw);
          } catch {}
        }

        if (parsedAlert?.status === 'DROPPED') continue;

        const alertMode =
          parsedAlert?.alertMode === 'CONSECUTIVE_GROUP' ||
          watcherInfo.alertMode === 'CONSECUTIVE_GROUP'
            ? 'CONSECUTIVE_GROUP'
            : 'ANY_SEAT';

        if (alertMode === 'CONSECUTIVE_GROUP') {
          const minSize = Math.max(
            2,
            Math.floor(Number(parsedAlert?.minGroupSize ?? watcherInfo.minGroupSize ?? 2) || 2)
          );
          const grpId = String(parsedAlert?.groupId || watcherInfo.groupId || 'default');
          const uid = String(parsedAlert?.userId || watcherInfo.userId || 'usr_guest');
          const bucketKey = `${uid}::${targetTopic}::${grpId}`;
          const arr = consecutiveBuckets.get(bucketKey) || [];
          arr.push({
            seatKey,
            alertId: watcherInfo.alertId,
            topic: targetTopic,
            minGroupSize: minSize,
          });
          consecutiveBuckets.set(bucketKey, arr);
          continue;
        }

        const alertCooldownKey = `${st.id}-${seatKey}-${targetTopic}`;
        const lastSent = dispatchCooldownMap.get(alertCooldownKey);

        if (lastSent && now.getTime() - lastSent < COOLDOWN_MS) {
          // Already notified within cooldown
          continue;
        }

        dispatchCooldownMap.set(alertCooldownKey, now.getTime());

        // Update alert record status in Redis to DROPPED
        if (watcherInfo.alertId && parsedAlert) {
          try {
            parsedAlert.status = 'DROPPED';
            parsedAlert.triggeredAt = now.toISOString();
            await redisSet(`prime-seat:alert:${watcherInfo.alertId}`, JSON.stringify(parsedAlert));
          } catch {}
        }

        const list = topicOpenSeats.get(targetTopic) || [];
        list.push(seatKey);
        topicOpenSeats.set(targetTopic, list);
      }

      // Evaluate CONSECUTIVE_GROUP buckets strictly against minGroupSize + physical layout
      for (const [bucketKey, entries] of consecutiveBuckets.entries()) {
        const minSize = Math.max(2, ...entries.map((e) => e.minGroupSize));
        const runs = findConsecutiveSeatGroups(
          entries.map((e) => e.seatKey),
          minSize,
          layoutSeats
        );
        if (runs.length === 0) {
          continue;
        }
        const matchedKeys = new Set(runs.flat());
        const matchedEntries = entries.filter((e) => matchedKeys.has(e.seatKey));
        const targetTopic = matchedEntries[0]?.topic || process.env.NTFY_TOPIC || 'prime-seat-alerts';
        const groupCooldownKey = `${st.id}-grp-${bucketKey}`;
        const lastSent = dispatchCooldownMap.get(groupCooldownKey);
        if (lastSent && now.getTime() - lastSent < COOLDOWN_MS) {
          continue;
        }
        dispatchCooldownMap.set(groupCooldownKey, now.getTime());

        for (const entry of matchedEntries) {
          if (entry.alertId) {
            try {
              const alertRaw = await redisGet(`prime-seat:alert:${entry.alertId}`);
              if (alertRaw) {
                const parsedAlert = JSON.parse(alertRaw);
                parsedAlert.status = 'DROPPED';
                parsedAlert.triggeredAt = now.toISOString();
                await redisSet(`prime-seat:alert:${entry.alertId}`, JSON.stringify(parsedAlert));
              }
            } catch {}
          }
        }

        try {
          const checkoutUrl = st.checkoutUrl || `https://www.amctheatres.com/showtimes/${st.id}/seats`;
          const openSeatKeys = matchedEntries.map((e) => e.seatKey);
          const payload = buildNtfyAlertPayload({
            topic: targetTopic,
            showtimeId: st.id,
            movieTitle,
            showDate: st.date,
            showTime: st.time,
            theatreName: TYSONS_THEATRE.name,
            auditoriumName: liveData.auditoriumName || layout.name,
            seatKeys: openSeatKeys,
            checkoutUrl,
            alertMode: 'CONSECUTIVE_GROUP',
            minGroupSize: minSize,
            layoutSeats,
          });
          const ntfyRes = await fetch('https://ntfy.sh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });

          const ntfyData = await ntfyRes.json().catch(() => ({}));
          dispatches.push({
            movieTitle,
            showtime: st.time,
            auditorium: liveData.auditoriumName || layout.name,
            seatKey: openSeatKeys.join(', '),
            topic: targetTopic,
            ntfyId: ntfyData?.id,
          });
        } catch (err) {
          console.error(`Failed to dispatch consecutive group alert for ${bucketKey}:`, err);
        }
      }

      // Dispatch one consolidated Singles + Group Highlights push per topic for ANY_SEAT watchers
      for (const [targetTopic, openSeatKeys] of topicOpenSeats.entries()) {
        try {
          const checkoutUrl = st.checkoutUrl || `https://www.amctheatres.com/showtimes/${st.id}/seats`;
          const payload = buildNtfyAlertPayload({
            topic: targetTopic,
            showtimeId: st.id,
            movieTitle,
            showDate: st.date,
            showTime: st.time,
            theatreName: TYSONS_THEATRE.name,
            auditoriumName: liveData.auditoriumName || layout.name,
            seatKeys: openSeatKeys,
            checkoutUrl,
            layoutSeats,
          });
          const ntfyRes = await fetch('https://ntfy.sh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });

          const ntfyData = await ntfyRes.json().catch(() => ({}));
          dispatches.push({
            movieTitle,
            showtime: st.time,
            auditorium: liveData.auditoriumName || layout.name,
            seatKey: openSeatKeys.join(', '),
            topic: targetTopic,
            ntfyId: ntfyData?.id,
          });
        } catch (err) {
          console.error(`Failed to dispatch alert for ${openSeatKeys.join(', ')} to ${targetTopic}:`, err);
        }
      }
    }

    // Clean up stale cooldown entries older than 2 hours
    const twoHoursAgo = now.getTime() - 2 * 60 * 60 * 1000;
    for (const [k, v] of dispatchCooldownMap.entries()) {
      if (v < twoHoursAgo) dispatchCooldownMap.delete(k);
    }

    const result: PollResult = {
      timestamp: now.toISOString(),
      theatre: TYSONS_THEATRE.name,
      source,
      scannedShowtimes,
      plfShowtimesFound: plfShowtimes,
      activeWatchersFound,
      dispatches,
    };

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { error: 'Cloud poller execution failed', details: err?.message },
      { status: 500 }
    );
  }
}
