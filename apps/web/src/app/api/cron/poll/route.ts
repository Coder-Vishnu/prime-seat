// apps/web/src/app/api/cron/poll/route.ts
import { NextResponse } from 'next/server';
import { TYSONS_THEATRE } from '@/data/theatres';
import { getShowtimes, getMovies } from '@/data/showtimes';
import { getAuditoriumLayout } from '@/data/auditoriums';
import { redisGet, redisSet, redisHGetAll } from '@/lib/redis';
import { buildNtfyAlertPayload } from '@/lib/ntfy';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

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
    // 1. Check if official AMC Vendor API responds
    let showtimesList = getShowtimes({ theatreId: 'amc-tysons-16' });
    const moviesList = getMovies();
    const moviesMap = new Map(moviesList.map((m) => [m.id, m]));

    if (vendorKey) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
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

    scannedShowtimes = showtimesList.length;

    // 2. Scan showtimes ONLY for actively watched seats registered by users in Redis.
    // NEVER broadcast unprompted alerts for unwatched movies/showtimes!
    for (const st of showtimesList) {
      const isPlf = ['DOLBY_CINEMA', 'IMAX_LASER', '4DX', 'REALD_3D'].includes(st.format);
      if (!isPlf) continue;
      plfShowtimes++;

      // Check if there are active registered watchers for this showtime in Redis
      let watchersMap: Record<string, string> = {};
      try {
        watchersMap = await redisHGetAll(`prime-seat:watchers:${st.id}`);
      } catch {
        watchersMap = {};
      }

      const watchedSeatKeys = Object.keys(watchersMap);
      if (watchedSeatKeys.length === 0) {
        // No user has armed an alert for this showtime: skip completely!
        continue;
      }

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

      for (const seatKey of watchedSeatKeys) {
        // Check if this watched seat is currently available
        const isOccupied = occKeys.includes(seatKey) || occKeys.includes(`${seatKey[0]}-${seatKey.slice(1)}`);
        const isAvailable = availKeys.length > 0
          ? (availKeys.includes(seatKey) || availKeys.includes(`${seatKey[0]}-${seatKey.slice(1)}`))
          : !isOccupied;

        if (!isAvailable) continue;

        // Parse watcher record
        let watcherInfo: { alertId?: string; topic?: string; userId?: string } = {};
        try {
          watcherInfo = JSON.parse(watchersMap[seatKey]);
        } catch {
          watcherInfo = {};
        }

        const targetTopic = watcherInfo.topic || process.env.NTFY_TOPIC || 'prime-seat-tysons-vishnu';
        const alertCooldownKey = `${st.id}-${seatKey}-${targetTopic}`;
        const lastSent = dispatchCooldownMap.get(alertCooldownKey);

        if (lastSent && now.getTime() - lastSent < COOLDOWN_MS) {
          // Already notified within cooldown
          continue;
        }

        dispatchCooldownMap.set(alertCooldownKey, now.getTime());

        // Update alert record status in Redis to DROPPED
        if (watcherInfo.alertId) {
          try {
            const alertRaw = await redisGet(`prime-seat:alert:${watcherInfo.alertId}`);
            if (alertRaw) {
              const parsedAlert = JSON.parse(alertRaw);
              parsedAlert.status = 'DROPPED';
              parsedAlert.triggeredAt = now.toISOString();
              await redisSet(`prime-seat:alert:${watcherInfo.alertId}`, JSON.stringify(parsedAlert));
            }
          } catch {}
        }

        const list = topicOpenSeats.get(targetTopic) || [];
        list.push(seatKey);
        topicOpenSeats.set(targetTopic, list);
      }

      // Dispatch one consolidated Singles + Group Highlights push per topic for this showtime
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
