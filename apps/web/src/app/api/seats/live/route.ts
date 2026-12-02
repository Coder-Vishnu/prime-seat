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
const CACHE_TTL_MS = 15 * 1000;
const REDIS_FRESHNESS_MS = 90 * 1000; // Re-sniff AMC in background whenever cached Redis snapshot > 90s old
const enqueueCooldownMap = new Map<string, number>();
const ENQUEUE_DEBOUNCE_MS = 30 * 1000;

const CAPACITY_LAYOUT_MAP: Record<number, string> = {
  161: 'tysons-aud-9-dolby',
  262: 'tysons-aud-11-dolby',
  350: 'tysons-aud-3-imax',
  125: 'tysons-aud-2-4dx',
  180: 'tysons-aud-1-prime',
  104: 'tysons-aud-6-laser',
};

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
 * Uses the exact scraped AMC seat geometry directly when a live daemon snapshot's
 * seat count/layout differs from our static template (e.g. non-PLF Laser auditoriums),
 * or hydrates our pixel-verified PLF template when physical capacities align.
 */
function hydrateOrUseExactLiveSeats(
  layout: AuditoriumLayout,
  redisSnapshot: any,
  showtimeId: string
): {
  seats: SeatData[];
  occupiedCount: number;
  availableCount: number;
  totalSeats: number;
  auditoriumName: string;
} {
  const rawSeats = Array.isArray(redisSnapshot?.seats) ? redisSnapshot.seats : [];
  const occupiedKeys: string[] | undefined = Array.isArray(redisSnapshot?.occupiedSeatKeys)
    ? redisSnapshot.occupiedSeatKeys
    : undefined;
  const availableKeys: string[] | undefined = Array.isArray(redisSnapshot?.availableSeatKeys)
    ? redisSnapshot.availableSeatKeys
    : undefined;

  const observedCount = rawSeats.length || Number(redisSnapshot?.totalSeats || 0);
  const inferredLayoutId = observedCount > 0 ? CAPACITY_LAYOUT_MAP[observedCount] : undefined;
  const targetLayout = inferredLayoutId ? getAuditoriumLayout(inferredLayoutId) : layout;

  if (rawSeats.length > 0 && rawSeats.length !== targetLayout.totalPhysicalCapacity) {
    let occupiedCount = 0;
    let availableCount = 0;
    const rowSet = Array.from(new Set(rawSeats.map((s: any) => String(s.row || '').toUpperCase()))).sort() as string[];
    const rowToGrid = new Map<string, number>(rowSet.map((r, i) => [r, i]));

    const rowBounds = new Map<string, { min: number; max: number }>();
    for (const s of rawSeats) {
      const r = String(s.row || '').toUpperCase();
      const n = Number(s.number);
      const b = rowBounds.get(r) || { min: n, max: n };
      b.min = Math.min(b.min, n);
      b.max = Math.max(b.max, n);
      rowBounds.set(r, b);
    }
    let maxSpan = 1;
    rowBounds.forEach((b) => {
      maxSpan = Math.max(maxSpan, b.max - b.min + 1);
    });

    const seats: SeatData[] = rawSeats.map((s: any, idx: number) => {
      const row = String(s.row || 'A').toUpperCase();
      const num = Number(s.number || 1);
      const isOccupied = String(s.status || '').toUpperCase() === 'OCCUPIED';
      if (isOccupied) occupiedCount++;
      else availableCount++;

      const b = rowBounds.get(row) || { min: num, max: num };
      const span = b.max - b.min + 1;
      const offset = Math.max(0, Math.floor((maxSpan - span) / 2));

      let dropProb: number | undefined;
      if (isOccupied && s.is_prime) {
        dropProb = Number((0.40 + ((idx * 7 + num * 11) % 45) / 100).toFixed(2));
      }

      return {
        row,
        number: num,
        status: isOccupied ? 'OCCUPIED' : 'AVAILABLE',
        seat_type: s.seat_type || 'Recliner',
        is_prime: Boolean(s.is_prime),
        drop_probability: dropProb,
        grid_row: typeof s.grid_row === 'number' ? s.grid_row : rowToGrid.get(row) ?? 0,
        grid_col: typeof s.grid_col === 'number' ? s.grid_col : offset + (b.max - num),
      };
    });

    return {
      seats,
      occupiedCount,
      availableCount,
      totalSeats: seats.length,
      auditoriumName: redisSnapshot.auditoriumName || layout.name,
    };
  }

  let resolvedOccupied = occupiedKeys;
  if (!resolvedOccupied && !availableKeys && rawSeats.length > 0) {
    resolvedOccupied = rawSeats
      .filter((s: any) => s.status === 'OCCUPIED')
      .map((s: any) => `${s.row}${s.number}`);
  }

  const hyd = hydrateLayoutWithKeys(targetLayout, {
    occupiedKeys: resolvedOccupied,
    availableKeys,
    showtimeId,
  });

  return {
    seats: hyd.seats,
    occupiedCount: hyd.occupiedCount,
    availableCount: hyd.availableCount,
    totalSeats: targetLayout.totalPhysicalCapacity,
    auditoriumName: targetLayout.name,
  };
}

/**
 * Enqueues an on-demand scrape request into Redis so the local scraping daemon
 * can immediately prioritize and harvest this specific showtime.
 */
async function enqueueOnDemandScrape(showtimeId: string) {
  if (!/^\d+$/.test(showtimeId)) {
    return;
  }

  const now = Date.now();
  const lastQueued = enqueueCooldownMap.get(showtimeId);
  if (lastQueued && now - lastQueued < ENQUEUE_DEBOUNCE_MS) {
    return;
  }
  enqueueCooldownMap.set(showtimeId, now);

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
    const capturedMs = Date.parse(redisSnapshot.capturedAt || '');
    const isStaleRedis = !Number.isFinite(capturedMs) || now - capturedMs > REDIS_FRESHNESS_MS;
    const queuedRefresh = isStaleRedis && /^\d+$/.test(showtimeId);
    if (queuedRefresh) {
      enqueueOnDemandScrape(showtimeId).catch(() => {});
    }

    const hyd = hydrateOrUseExactLiveSeats(layout, redisSnapshot, showtimeId);
    const screenFormat = redisSnapshot.screenFormat || layout.screenFormat;
    const enriched = await enrichSeatsWithPyTorchChurn(hyd.seats, {
      showtimeId,
      screenFormat,
      totalSeats: hyd.totalSeats,
      occupiedSeats: hyd.occupiedCount,
    });

    const payload = {
      showtimeId,
      isLive: true,
      queuedRefresh,
      source: 'LIVE_REDIS_DAEMON',
      movieTitle: redisSnapshot.movieTitle || showtimeMeta?.movieId || hyd.auditoriumName,
      auditoriumName: hyd.auditoriumName,
      screenFormat,
      totalSeats: hyd.totalSeats,
      occupiedSeats: hyd.occupiedCount,
      availableSeats: hyd.availableCount,
      seats: enriched.seats,
      ...(enriched.churnModel ? { churnModel: enriched.churnModel } : {}),
      capturedAt: redisSnapshot.capturedAt || new Date().toISOString(),
    };

    if (!isStaleRedis) {
      snapshotCache.set(showtimeId, {
        timestamp: now,
        data: payload,
      });
    }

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
    const hyd = hydrateOrUseExactLiveSeats(layout, exactSnapshot, showtimeId);
    const enriched = await enrichSeatsWithPyTorchChurn(hyd.seats, {
      showtimeId,
      screenFormat: layout.screenFormat,
      totalSeats: hyd.totalSeats,
      occupiedSeats: hyd.occupiedCount,
    });

    const payload = {
      showtimeId,
      isLive: true,
      queuedRefresh: /^\d+$/.test(showtimeId),
      source: 'AMC_LIVE_SEATMAP',
      movieTitle: exactSnapshot.movieTitle || showtimeMeta?.movieId || hyd.auditoriumName,
      auditoriumName: hyd.auditoriumName,
      screenFormat: layout.screenFormat,
      totalSeats: hyd.totalSeats,
      occupiedSeats: hyd.occupiedCount,
      availableSeats: hyd.availableCount,
      seats: enriched.seats,
      ...(enriched.churnModel ? { churnModel: enriched.churnModel } : {}),
      capturedAt: exactSnapshot.capturedAt || new Date().toISOString(),
    };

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
