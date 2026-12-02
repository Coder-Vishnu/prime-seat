// apps/web/tests/LiveSeatsApi.test.ts
import { describe, it, expect } from 'vitest';
import { GET } from '../src/app/api/seats/live/route';
import { NextRequest } from 'next/server';

describe('Milestone 10.0 Task 3: Live AMC Seat Hydration API', () => {
  it('returns 400 when showtimeId is missing', async () => {
    const req = new NextRequest('http://localhost:3000/api/seats/live');
    const res = await GET(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Missing showtimeId');
  });

  it('falls back gracefully to physical architectural layout for mock/test showtime IDs', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=test-showtime-1&auditoriumId=tysons-aud-11-dolby'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.showtimeId).toBe('test-showtime-1');
    expect(json.totalSeats).toBe(262); // Auditorium 11 Dolby capacity
    expect(json.seats.length).toBe(262);
    expect(json.source).toBe('ARCHITECTURAL_BASELINE');
  });

  it('correctly returns Auditorium 3 IMAX physical layout for mock IMAX showtime', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=test-imax&auditoriumId=tysons-aud-3-imax'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.totalSeats).toBe(350);
    expect(json.seats.length).toBe(350);
  });

  it('returns verified live AMC seatmap snapshot for 146117952 (Dune: Part Three 8:25 AM IMAX) matching official AMC booking screenshot', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=146117952&auditoriumId=tysons-aud-3-imax'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('146117952');
    expect(json.source).toBe('AMC_LIVE_SEATMAP');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(350);
    expect(json.occupiedSeats).toBeGreaterThanOrEqual(105);
    expect(json.availableSeats).toBe(350 - json.occupiedSeats);

    // Verify Row A through D are completely available (all 79 front row seats are solid gold in AMC)
    const frontRows = ['A', 'B', 'C', 'D'];
    const frontSeats = json.seats.filter((s: any) => frontRows.includes(s.row));
    expect(frontSeats.length).toBe(79);
    expect(frontSeats.every((s: any) => s.status === 'AVAILABLE')).toBe(true);

    // Verify Row E center occupied block
    const rowESeats = json.seats.filter((s: any) => s.row === 'E');
    const rowEOcc = rowESeats.filter((s: any) => s.status === 'OCCUPIED').map((s: any) => s.number);
    expect(rowEOcc.sort((a: number, b: number) => a - b)).toEqual([11, 12, 13, 14, 15, 16, 19]);
    const e17 = json.seats.find((s: any) => s.row === 'E' && s.number === 17);
    expect(e17.status).toBe('AVAILABLE');

    // Verify Row H far right occupied seats H1 and H2
    const h1 = json.seats.find((s: any) => s.row === 'H' && s.number === 1);
    const h2 = json.seats.find((s: any) => s.row === 'H' && s.number === 2);
    expect(h1.status).toBe('OCCUPIED');
    expect(h2.status).toBe('OCCUPIED');
  });

  it('returns verified live AMC seatmap snapshot for 148208230 (The Hunger Games 6:40 PM Dolby Cinema)', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=148208230&auditoriumId=tysons-aud-11-dolby'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('148208230');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(262);
    expect(json.occupiedSeats).toBeGreaterThanOrEqual(25);
    expect(json.availableSeats).toBe(262 - json.occupiedSeats);

    // Verify key occupied seats from AMC DOM
    const occupiedSeats = json.seats.filter((s: any) => s.status === 'OCCUPIED').map((s: any) => `${s.row}${s.number}`);
    expect(occupiedSeats).toContain('E12');
    expect(occupiedSeats).toContain('F11');
    expect(occupiedSeats).toContain('F12');
  });

  it('returns verified live AMC seatmap snapshot for Avengers: Doomsday 6:30 PM (Auditorium 11 Dolby Cinema)', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=145280219&auditoriumId=tysons-aud-11-dolby'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('145280219');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(262);
    expect(json.occupiedSeats).toBeGreaterThanOrEqual(200);
    expect(json.availableSeats).toBe(262 - json.occupiedSeats);

    // Row A: all 26 physical seats present (front row remains mostly available)
    const rowA = json.seats.filter((s: any) => s.row === 'A');
    expect(rowA.length).toBe(26);
    expect(rowA.filter((s: any) => s.status === 'AVAILABLE').length).toBeGreaterThanOrEqual(20);

    // Rows C, E, F, G, H, J, L: high occupancy
    const fullOccupiedRows = ['C', 'E', 'F', 'G', 'H', 'J', 'L'];
    const fullOccupiedSeats = json.seats.filter((s: any) => fullOccupiedRows.includes(s.row));
    expect(fullOccupiedSeats.filter((s: any) => s.status === 'OCCUPIED').length).toBeGreaterThan(150);

    // Verify Row D is centered (min grid_col: 4.5, max: 20.5)
    const rowD = json.seats.filter((s: any) => s.row === 'D');
    expect(rowD.length).toBe(17);
    expect(Math.min(...rowD.map((s: any) => s.grid_col))).toBe(4.5);
    expect(Math.max(...rowD.map((s: any) => s.grid_col))).toBe(20.5);

    // Verify Row E is centered (min: 1, max: 24)
    const rowE = json.seats.filter((s: any) => s.row === 'E');
    expect(rowE.length).toBe(24);
    expect(Math.min(...rowE.map((s: any) => s.grid_col))).toBe(1);
    expect(Math.max(...rowE.map((s: any) => s.grid_col))).toBe(24);

    // Verify right-to-left seat numbering is preserved in live response: Seat 1 is on the right
    const rowASeat1 = rowA.find((s: any) => s.number === 1);
    const rowASeat26 = rowA.find((s: any) => s.number === 26);
    expect(rowASeat1.grid_col).toBe(25);
    expect(rowASeat26.grid_col).toBe(0);
  });

  it('hydrates live seatmap directly from Upstash Redis when background daemon has published', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token';

    const originalFetch = global.fetch;
    global.fetch = async (url: any, init?: any) => {
      if (String(url).includes('mock-redis.upstash.io')) {
        return new Response(
          JSON.stringify({
            result: JSON.stringify({
              showtimeId: 'redis-live-test',
              movieTitle: 'Test Live Movie',
              occupiedSeatKeys: ['E12', 'F11', 'F12'],
              capturedAt: new Date().toISOString(),
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, init);
    };

    try {
      const req = new NextRequest(
        'http://localhost:3000/api/seats/live?showtimeId=redis-live-test&auditoriumId=tysons-aud-11-dolby'
      );
      const res = await GET(req);
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(json.source).toBe('LIVE_REDIS_DAEMON');
      expect(json.isLive).toBe(true);
      expect(json.occupiedSeats).toBe(3);
      expect(json.availableSeats).toBe(259); // 262 - 3
      const occ = json.seats.filter((s: any) => s.status === 'OCCUPIED').map((s: any) => `${s.row}${s.number}`);
      expect(occ.sort()).toEqual(['E12', 'F11', 'F12']);
    } finally {
      global.fetch = originalFetch;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
    }
  });

  it('infers Auditorium 9 (161 seats) from snapshot capacity and enqueues refresh when Redis snapshot is stale (>90s)', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token';

    const originalFetch = global.fetch;
    let queuedScrape = false;
    const staleTimestamp = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    global.fetch = async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes('/lpush/prime-seat:scrape-queue/149101802')) {
        queuedScrape = true;
        return new Response(JSON.stringify({ result: 1 }), { status: 200 });
      }
      if (urlStr.includes('/get/prime-seat:seats:149101802')) {
        return new Response(
          JSON.stringify({
            result: JSON.stringify({
              showtimeId: '149101802',
              movieTitle: 'Focker In-Law',
              totalSeats: 161,
              occupiedSeatKeys: ['A10', 'F10', 'G9', 'G10'],
              capturedAt: staleTimestamp,
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, init);
    };

    try {
      const req = new NextRequest(
        'http://localhost:3000/api/seats/live?showtimeId=149101802&auditoriumId=tysons-aud-11-dolby'
      );
      const res = await GET(req);
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(json.source).toBe('LIVE_REDIS_DAEMON');
      expect(json.totalSeats).toBe(161);
      expect(json.auditoriumName).toContain('Auditorium 9');
      expect(json.occupiedSeats).toBe(4);
      expect(json.queuedRefresh).toBe(true);
      expect(queuedScrape).toBe(true);
    } finally {
      global.fetch = originalFetch;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
    }
  });

  it('forwards X-PrimeSeat-Key to FastAPI PyTorch churn endpoint and returns churnModel', async () => {
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-redis.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token';
    process.env.FASTAPI_URL = 'https://mock-tunnel.trycloudflare.com';
    process.env.FASTAPI_API_KEY = 'tunnel-secret-abc';

    const originalFetch = global.fetch;
    let receivedKeyHeader: string | undefined;

    global.fetch = async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes('/get/prime-seat:seats:pytorch-test')) {
        return new Response(
          JSON.stringify({
            result: JSON.stringify({
              showtimeId: 'pytorch-test',
              movieTitle: 'Avengers: Doomsday',
              occupiedSeatKeys: ['F10', 'F11'],
              capturedAt: new Date().toISOString(),
            }),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr === 'https://mock-tunnel.trycloudflare.com/api/v1/analytics/churn') {
        const headers = (init?.headers || {}) as Record<string, string>;
        receivedKeyHeader = headers['X-PrimeSeat-Key'];
        return new Response(
          JSON.stringify({
            modelVersion: 'SeatChurnClassifier-v1',
            scores: { F10: 0.87, F11: 0.79 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, init);
    };

    try {
      const req = new NextRequest(
        'http://localhost:3000/api/seats/live?showtimeId=pytorch-test&auditoriumId=tysons-aud-11-dolby'
      );
      const res = await GET(req);
      expect(res.status).toBe(200);
      const json = await res.json();

      expect(receivedKeyHeader).toBe('tunnel-secret-abc');
      expect(json.churnModel).toBe('SeatChurnClassifier-v1');
      const f10 = json.seats.find((s: any) => s.row === 'F' && s.number === 10);
      expect(f10?.drop_probability).toBe(0.87);
    } finally {
      global.fetch = originalFetch;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      delete process.env.FASTAPI_URL;
      delete process.env.FASTAPI_API_KEY;
    }
  });
});
