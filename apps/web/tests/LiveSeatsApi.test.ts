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
    expect(json.availableSeats).toBe(243);
    expect(json.occupiedSeats).toBe(107);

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

  it('returns verified live AMC seatmap snapshot for 148208230 (The Hunger Games 6:40 PM Dolby Cinema) matching AMC live booking chart', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=148208230&auditoriumId=tysons-aud-11-dolby'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('148208230');
    expect(json.source).toBe('AMC_LIVE_SEATMAP');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(262);
    expect(json.availableSeats).toBe(237);
    expect(json.occupiedSeats).toBe(25);

    // Verify exact occupied seats from AMC DOM
    const occupiedSeats = json.seats.filter((s: any) => s.status === 'OCCUPIED').map((s: any) => `${s.row}${s.number}`);
    expect(occupiedSeats.sort()).toEqual([
      'E12',
      'F11', 'F12', 'F13', 'F14',
      'G13', 'G14', 'G15', 'G17', 'G18',
      'H11', 'H13', 'H14',
      'J13', 'J14', 'J15', 'J16', 'J17', 'J18',
      'K15',
      'L15', 'L16', 'L7', 'L8', 'L9'
    ].sort());
  });

  it('returns verified live AMC seatmap snapshot for Avengers: Doomsday 6:30 PM (Auditorium 11 Dolby Cinema) matching AMC live booking chart', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=145280219&auditoriumId=tysons-aud-11-dolby'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('145280219');
    expect(json.source).toBe('AMC_LIVE_SEATMAP');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(262);
    expect(json.availableSeats).toBe(37);
    expect(json.occupiedSeats).toBe(225);

    // Row A: all 26 seats are available
    const rowA = json.seats.filter((s: any) => s.row === 'A');
    expect(rowA.length).toBe(26);
    expect(rowA.every((s: any) => s.status === 'AVAILABLE')).toBe(true);

    // Row B: exactly 5 seats available: B3, B4, B6, B9, B18
    const rowB = json.seats.filter((s: any) => s.row === 'B');
    const rowBAvail = rowB.filter((s: any) => s.status === 'AVAILABLE').map((s: any) => s.number).sort((a: number, b: number) => a - b);
    expect(rowBAvail).toEqual([3, 4, 6, 9, 18]);

    // Rows C, E, F, G, H, J, L: 100% occupied
    const fullOccupiedRows = ['C', 'E', 'F', 'G', 'H', 'J', 'L'];
    const fullOccupiedSeats = json.seats.filter((s: any) => fullOccupiedRows.includes(s.row));
    expect(fullOccupiedSeats.every((s: any) => s.status === 'OCCUPIED')).toBe(true);

    // Row D: center ADA companion seats D13 and D14 are available
    const d13 = json.seats.find((s: any) => s.row === 'D' && s.number === 13);
    const d14 = json.seats.find((s: any) => s.row === 'D' && s.number === 14);
    expect(d13.status).toBe('AVAILABLE');
    expect(d14.status).toBe('AVAILABLE');

    // Row K: ADA companion seats K12, K13, K18, K19 are available
    const rowKAvail = json.seats.filter((s: any) => s.row === 'K' && s.status === 'AVAILABLE').map((s: any) => s.number).sort((a: number, b: number) => a - b);
    expect(rowKAvail).toEqual([12, 13, 18, 19]);

    // Verify prime seats in E-H center 8-19 are all occupied with drop probability scored
    const primeSeats = json.seats.filter((s: any) => s.is_prime);
    expect(primeSeats.length).toBe(48);
    expect(primeSeats.every((s: any) => s.status === 'OCCUPIED')).toBe(true);
    expect(primeSeats.every((s: any) => typeof s.drop_probability === 'number' && s.drop_probability > 0)).toBe(true);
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
});
