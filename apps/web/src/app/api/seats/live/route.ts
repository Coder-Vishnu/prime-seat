// apps/web/src/app/api/seats/live/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from 'redis';
import { getAuditoriumLayout, AuditoriumLayout } from '@/data/auditoriums';
import liveSnapshots from '@/data/live_seat_snapshots.json';
import scheduleDb from '@/data/tysons_schedule_db.json';
import { SeatData } from '@/hooks/useAuditoriumStream';
import { proxyJsonToFastApi } from '@/lib/fastapi';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
};

interface CachedSeatSnapshot {
  timestamp: number;
  data: any;
}

const snapshotCache = new Map<string, CachedSeatSnapshot>();
const CACHE_TTL_MS = 60 * 1000;

function findShowtimeInSchedule(id: string) {
  const dates = (scheduleDb as any).dates || {};
  for (const dateKey of Object.keys(dates)) {
    const list = dates[dateKey];
    if (Array.isArray(list)) {
      const match = list.find((s: any) => s.id === id);
      if (match) return match;
    }
  }
  return null;
}

/**
 * Hydrates a physical auditorium layout with exact occupied/available seat state.
 */
function hydrateLayoutWithKeys(
  layout: AuditoriumLayout,
  options: {
    occupiedKeys?: string[];
    availableKeys?: string[];
    showtimeId: string;
  }
): { seats: SeatData[]; occupiedCount: number; availableCount: number } {
  const occSet = options.occupiedKeys ? new Set(options.occupiedKeys) : null;
  const availSet = options.availableKeys ? new Set(options.availableKeys) : null;

  let occupiedCount = 0;
  let availableCount = 0;

  const seats: SeatData[] = layout.seats.map((seat, idx) => {
    const k1 = `${seat.row}${seat.number}`;
    const k2 = `${seat.row}-${seat.number}`;

    let isOccupied = false;
    if (occSet) {
      isOccupied = occSet.has(k1) || occSet.has(k2);
    } else if (availSet) {
      isOccupied = !availSet.has(k1) && !availSet.has(k2);
    }

    if (isOccupied) {
      occupiedCount++;
    } else {
      availableCount++;
    }

    let dropProb: number | undefined;
    if (isOccupied && seat.is_prime) {
      dropProb = Number((0.40 + ((idx * 7 + seat.number * 11) % 45) / 100).toFixed(2));
    }

    return {
      ...seat,
      status: isOccupied ? 'OCCUPIED' : 'AVAILABLE',
      drop_probability: dropProb,
    };
  });

  return { seats, occupiedCount, availableCount };
}

/**
 * Enriches occupied prime seats with real PyTorch SeatChurnClassifier inference
 * via the FastAPI service when FASTAPI_URL is configured (keeps heuristic fallback otherwise).
 */
async function enrichSeatsWithPyTorchChurn(
  seats: SeatData[],
  options: {
    showtimeId: string;
    screenFormat: string;
    totalSeats: number;
    occupiedSeats: number;
  }
): Promise<{ seats: SeatData[]; churnModel?: string }> {
  const occupiedPrime = seats.filter((s) => s.status === 'OCCUPIED' && s.is_prime);
  if (occupiedPrime.length === 0) {
    return { seats };
  }

  const maxRows = seats.reduce((acc, s) => Math.max(acc, (s.grid_row ?? 0) + 1), 12);
  const maxCols = seats.reduce((acc, s) => Math.max(acc, (s.grid_col ?? 0) + 1), 24);

  const res = await proxyJsonToFastApi<{ scores?: Record<string, number>; modelVersion?: string }>(
    '/api/v1/analytics/churn',
    {
      method: 'POST',
      body: JSON.stringify({
        showtimeId: options.showtimeId,
        screenFormat: options.screenFormat,
        totalSeats: Math.max(1, options.totalSeats),
        occupiedSeats: Math.max(0, options.occupiedSeats),
        maxRows,
        maxCols,
        deltaMinutes: 120,
        seats: occupiedPrime.map((s) => ({
          row: s.row,
          number: s.number,
          is_prime: s.is_prime,
          grid_row: s.grid_row,
          grid_col: s.grid_col,
        })),
      }),
    }
  );

  const scores = res?.status === 200 ? res.data?.scores : undefined;
  if (!scores) {
    return { seats };
  }

  return {
    churnModel: res?.data?.modelVersion || 'SeatChurnClassifier-v1',
    seats: seats.map((seat) => {
      const key = `${seat.row}${seat.number}`;
      return scores[key] !== undefined ? { ...seat, drop_probability: scores[key] } : seat;
    }),
  };
}

/**
 * Direct AMC Mobile API Ingress (Option 1).
 * Fetches real-time performance seating layout directly from AMC API.
 */
async function fetchDirectAmcSeatmap(showtimeId: string): Promise<any | null> {
  if (!/^\d+$/.test(showtimeId)) return null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3500);

  try {
    const amcUrl = `https://api.amctheatres.com/v2/seating-layouts/1201/${showtimeId}`;
    const headers: Record<string, string> = {
      'User-Agent': 'AMC-Theatres/6.44.0 (iPhone; iOS 17.5.1; Scale/3.00)',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9',
    };

    if (process.env.AMC_VENDOR_KEY) {
      headers['X-AMC-Vendor-Key'] = process.env.AMC_VENDOR_KEY;
    }

    const res = await fetch(amcUrl, {
      headers,
      signal: controller.signal,
      next: { revalidate: 30 },
    });

    if (!res.ok) {
      return null;
    }

    const json = await res.json();
    return json;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

let redisClient: ReturnType<typeof createClient> | null = null;
let redisConnectPromise: Promise<any> | null = null;

async function getRedisClient() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.includes('[SENSITIVE]')) {
    return null;
  }
  if (!redisClient) {
    try {
      redisClient = createClient({
        url: redisUrl,
        socket: {
          connectTimeout: 2500,
        },
      });
      redisClient.on('error', (err) => {
        console.warn('[Redis] Connection warning:', err);
      });
      redisConnectPromise = redisClient.connect().catch((err) => {
        console.warn('[Redis] Initial connect failed:', err);
        redisClient = null;
        redisConnectPromise = null;
      });
      await redisConnectPromise;
    } catch {
      redisClient = null;
    }
  }
  return redisClient;
}

/**
 * Fetches real-time seat snapshot published by the background scraper daemon from Redis.
 * Prioritizes Upstash HTTPS REST (port 443, firewall-safe) before native REDIS_URL.
 */
async function fetchFromRedis(showtimeId: string): Promise<any | null> {
  // 1. Upstash HTTPS REST API (port 443, immune to campus/public Wi-Fi blocks)
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (url && token && !url.includes('[SENSITIVE]')) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 1500);

      const redisRes = await fetch(`${url.replace(/\/$/, '')}/get/prime-seat:seats:${showtimeId}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timeoutId);

      if (redisRes.ok) {
        const data = await redisRes.json();
        if (data && data.result) {
          return typeof data.result === 'string' ? JSON.parse(data.result) : data.result;
        }
        return null;
      }
    } catch (err) {
      console.warn('[LiveSeatsApi] Upstash Redis read error:', err);
    }
  }

  // 2. Fallback to Direct Redis connection via REDIS_URL
  try {
    const client = await getRedisClient();
    if (client && client.isOpen) {
      const val = await client.get(`prime-seat:seats:${showtimeId}`);
      if (val) {
        return typeof val === 'string' ? JSON.parse(val) : val;
      }
    }
  } catch (err) {
    console.warn('[LiveSeatsApi] Redis client query error:', err);
  }

  return null;
}

/**
 * Enqueues an on-demand scrape request into Redis so the local scraping daemon
 * can immediately prioritize and harvest this specific showtime.
 */
async function enqueueOnDemandScrape(showtimeId: string) {
  // 1. Prefer Upstash HTTPS REST API (port 443)
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token && !url.includes('[SENSITIVE]')) {
    try {
      await fetch(`${url.replace(/\/$/, '')}/lpush/prime-seat:scrape-queue/${showtimeId}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      return;
    } catch {}
  }

  // 2. Fallback to native Redis client
  try {
    const client = await getRedisClient();
    if (client && client.isOpen) {
      await client.lPush('prime-seat:scrape-queue', showtimeId);
    }
  } catch {
    // Non-blocking fallback
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const showtimeId = searchParams.get('showtimeId') || '';
  const auditoriumId = searchParams.get('auditoriumId') || 'tysons-aud-11-dolby';

  if (!showtimeId) {
    return NextResponse.json({ error: 'Missing showtimeId' }, { status: 400 });
  }

  const now = Date.now();

  // 1. Check in-memory freshness cache (<60s TTL)
  const cached = snapshotCache.get(showtimeId);
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return NextResponse.json({
      ...cached.data,
      cached: true,
    });
  }

  const showtimeMeta = findShowtimeInSchedule(showtimeId);
  const effectiveAuditoriumId = showtimeMeta?.auditoriumId || auditoriumId;
  const layout = getAuditoriumLayout(effectiveAuditoriumId);

  // 2. Check Upstash / Cloud Redis (Autonomous Live Scraping Daemon)
  const redisSnapshot = await fetchFromRedis(showtimeId);
  if (redisSnapshot) {
    let occupiedKeys: string[] | undefined = Array.isArray(redisSnapshot.occupiedSeatKeys)
      ? redisSnapshot.occupiedSeatKeys
      : undefined;
    let availableKeys: string[] | undefined = Array.isArray(redisSnapshot.availableSeatKeys)
      ? redisSnapshot.availableSeatKeys
      : undefined;

    if (!occupiedKeys && !availableKeys && Array.isArray(redisSnapshot.seats)) {
      occupiedKeys = redisSnapshot.seats
        .filter((s: any) => s.status === 'OCCUPIED')
        .map((s: any) => `${s.row}${s.number}`);
    }

    const hyd = hydrateLayoutWithKeys(layout, {
      occupiedKeys,
      availableKeys,
      showtimeId,
    });
    const screenFormat = redisSnapshot.screenFormat || layout.screenFormat;
    const enriched = await enrichSeatsWithPyTorchChurn(hyd.seats, {
      showtimeId,
      screenFormat,
      totalSeats: layout.totalPhysicalCapacity,
      occupiedSeats: hyd.occupiedCount,
    });

    const payload = {
      showtimeId,
      isLive: true,
      source: 'LIVE_REDIS_DAEMON',
      movieTitle: redisSnapshot.movieTitle || showtimeMeta?.movieId || layout.name,
      auditoriumName: layout.name,
      screenFormat,
      totalSeats: layout.totalPhysicalCapacity,
      occupiedSeats: hyd.occupiedCount,
      availableSeats: hyd.availableCount,
      seats: enriched.seats,
      ...(enriched.churnModel ? { churnModel: enriched.churnModel } : {}),
      capturedAt: redisSnapshot.capturedAt || new Date().toISOString(),
    };

    snapshotCache.set(showtimeId, {
      timestamp: now,
      data: payload,
    });

    return NextResponse.json(
      {
        ...payload,
        cached: false,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } else {
    // Showtime not yet cached in Redis: enqueue on-demand scrape request for the daemon
    enqueueOnDemandScrape(showtimeId).catch(() => {});
  }

  // 3. Check verified live seat snapshots (Instant 0-latency ground truth)
  const exactSnapshot = (liveSnapshots as Record<string, any>)[showtimeId];
  if (exactSnapshot) {
    let occupiedKeys: string[] | undefined = Array.isArray(exactSnapshot.occupiedSeatKeys)
      ? exactSnapshot.occupiedSeatKeys
      : undefined;
    let availableKeys: string[] | undefined = Array.isArray(exactSnapshot.availableSeatKeys)
      ? exactSnapshot.availableSeatKeys
      : undefined;

    if (!occupiedKeys && !availableKeys && Array.isArray(exactSnapshot.seats)) {
      occupiedKeys = exactSnapshot.seats
        .filter((s: any) => s.status === 'OCCUPIED')
        .map((s: any) => `${s.row}${s.number}`);
    }

    const hyd = hydrateLayoutWithKeys(layout, {
      occupiedKeys,
      availableKeys,
      showtimeId,
    });
    const enriched = await enrichSeatsWithPyTorchChurn(hyd.seats, {
      showtimeId,
      screenFormat: layout.screenFormat,
      totalSeats: layout.totalPhysicalCapacity,
      occupiedSeats: hyd.occupiedCount,
    });

    const payload = {
      showtimeId,
      isLive: true,
      source: 'AMC_LIVE_SEATMAP',
      movieTitle: exactSnapshot.movieTitle || showtimeMeta?.movieId || layout.name,
      auditoriumName: layout.name,
      screenFormat: layout.screenFormat,
      totalSeats: layout.totalPhysicalCapacity,
      occupiedSeats: hyd.occupiedCount,
      availableSeats: hyd.availableCount,
      seats: enriched.seats,
      ...(enriched.churnModel ? { churnModel: enriched.churnModel } : {}),
      capturedAt: exactSnapshot.capturedAt || new Date().toISOString(),
    };

    snapshotCache.set(showtimeId, {
      timestamp: now,
      data: payload,
    });

    return NextResponse.json(
      {
        ...payload,
        cached: false,
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  // 3. Option 1: Direct AMC Mobile API Ingress
  const liveAmcData = await fetchDirectAmcSeatmap(showtimeId);
  if (liveAmcData && Array.isArray(liveAmcData.seats)) {
    const occupiedKeys: string[] = [];
    for (const seatItem of liveAmcData.seats) {
      const row = seatItem.row || seatItem.rowName;
      const num = seatItem.number || seatItem.seatNumber;
      const status = (seatItem.status || '').toLowerCase();
      if (status === 'reserved' || status === 'sold' || status === 'unavailable') {
        occupiedKeys.push(`${row}${num}`);
      }
    }

    const hyd = hydrateLayoutWithKeys(layout, { occupiedKeys, showtimeId });
    const enriched = await enrichSeatsWithPyTorchChurn(hyd.seats, {
      showtimeId,
      screenFormat: layout.screenFormat,
      totalSeats: layout.totalPhysicalCapacity,
      occupiedSeats: hyd.occupiedCount,
    });
    const payload = {
      showtimeId,
      isLive: true,
      source: 'AMC_DIRECT_API',
      movieTitle: showtimeMeta?.movieId || layout.name,
      auditoriumName: layout.name,
      screenFormat: layout.screenFormat,
      totalSeats: layout.totalPhysicalCapacity,
      occupiedSeats: hyd.occupiedCount,
      availableSeats: hyd.availableCount,
      seats: enriched.seats,
      ...(enriched.churnModel ? { churnModel: enriched.churnModel } : {}),
      capturedAt: new Date().toISOString(),
    };

    snapshotCache.set(showtimeId, {
      timestamp: now,
      data: payload,
    });

    return NextResponse.json(payload, { headers: NO_CACHE_HEADERS });
  }

  // 4. Default Architectural Seating (No fake mock clusters)
  // When no tickets have been booked yet (or prior to ticketing opening),
  // physical seats are presented as open and available for booking.
  const seats: SeatData[] = layout.seats.map((seat) => ({
    ...seat,
    status: 'AVAILABLE',
    drop_probability: undefined,
  }));

  const payload = {
    showtimeId,
    isLive: false,
    source: 'ARCHITECTURAL_BASELINE',
    movieTitle: showtimeMeta?.movieId || layout.name,
    auditoriumName: layout.name,
    screenFormat: layout.screenFormat,
    totalSeats: layout.totalPhysicalCapacity,
    occupiedSeats: 0,
    availableSeats: layout.totalPhysicalCapacity,
    seats,
    capturedAt: new Date().toISOString(),
  };

  // Do NOT cache baseline fallbacks: allow on-demand background scrapes to surface immediately
  return NextResponse.json(payload, { headers: NO_CACHE_HEADERS });
}
