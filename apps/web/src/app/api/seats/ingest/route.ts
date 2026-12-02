// apps/web/src/app/api/seats/ingest/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from 'redis';
import { proxyJsonToFastApi } from '@/lib/fastapi';

let redisClient: ReturnType<typeof createClient> | null = null;

async function getRedisClient() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl.includes('[SENSITIVE]')) {
    return null;
  }
  if (!redisClient) {
    try {
      redisClient = createClient({
        url: redisUrl,
        socket: { connectTimeout: 3000 },
      });
      await redisClient.connect();
    } catch {
      redisClient = null;
    }
  }
  return redisClient;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const proxied = await proxyJsonToFastApi('/api/v1/seats/ingest', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (proxied) {
      return NextResponse.json(proxied.data, { status: proxied.status });
    }

    const {
      showtimeId,
      movieTitle,
      auditoriumName,
      screenFormat,
      totalSeats,
      occupiedSeats,
      availableSeats,
      occupiedSeatKeys,
      seats,
    } = body;

    if (!showtimeId) {
      return NextResponse.json({ error: 'Missing showtimeId' }, { status: 400 });
    }

    const payload = {
      showtimeId: String(showtimeId),
      isLive: true,
      source: 'LIVE_CLIENT_INGRESS',
      movieTitle: movieTitle || 'AMC Presentation',
      auditoriumName: auditoriumName || `Auditorium (${totalSeats || (seats ? seats.length : 0)} seats)`,
      screenFormat: screenFormat || 'STANDARD',
      totalSeats: totalSeats || (seats ? seats.length : 0),
      occupiedSeats: occupiedSeats ?? (occupiedSeatKeys ? occupiedSeatKeys.length : 0),
      availableSeats: availableSeats ?? ((totalSeats || 0) - (occupiedSeats || 0)),
      occupiedSeatKeys: occupiedSeatKeys || [],
      seats: seats || [],
      capturedAt: new Date().toISOString(),
    };

    // 1. Prefer Upstash HTTPS REST API (port 443, firewall-safe)
    const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    if (url && token && !url.includes('[SENSITIVE]')) {
      try {
        await fetch(`${url.replace(/\/$/, '')}/set/prime-seat:seats:${showtimeId}?ex=7200`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(payload),
        });
      } catch (e) {
        console.warn('REST API ingest fallback error:', e);
      }
    } else {
      // 2. Native Redis fallback
      const client = await getRedisClient();
      if (client && client.isOpen) {
        await client.set(`prime-seat:seats:${showtimeId}`, JSON.stringify(payload), {
          EX: 7200, // 2-hour TTL
        });
      }
    }

    return NextResponse.json({
      success: true,
      showtimeId,
      totalSeats: payload.totalSeats,
      occupiedSeats: payload.occupiedSeats,
      message: `Successfully ingested real-time seatmap for showtime ${showtimeId}`,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Ingest failed' }, { status: 500 });
  }
}
