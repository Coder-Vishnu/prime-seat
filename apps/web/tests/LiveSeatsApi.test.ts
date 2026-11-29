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

  it('returns verified live AMC seatmap snapshot for 148208153 (Hunger Games 4:20 PM IMAX) matching official AMC booking screenshot', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=148208153&auditoriumId=tysons-aud-3-imax'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('148208153');
    expect(json.source).toBe('AMC_LIVE_SEATMAP');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(350);
    expect(json.availableSeats).toBe(256);
    expect(json.occupiedSeats).toBe(94);

    // Verify Row A through D are completely available (all 79 front row seats are solid gold in AMC)
    const frontRows = ['A', 'B', 'C', 'D'];
    const frontSeats = json.seats.filter((s: any) => frontRows.includes(s.row));
    expect(frontSeats.length).toBe(79);
    expect(frontSeats.every((s: any) => s.status === 'AVAILABLE')).toBe(true);

    // Verify Row E center occupied block with open single E16
    const rowESeats = json.seats.filter((s: any) => s.row === 'E');
    const rowEOcc = rowESeats.filter((s: any) => s.status === 'OCCUPIED').map((s: any) => s.number);
    expect(rowEOcc.sort((a: number, b: number) => a - b)).toEqual([10, 11, 12, 13, 14, 15, 17]);
    const e16 = json.seats.find((s: any) => s.row === 'E' && s.number === 16);
    expect(e16.status).toBe('AVAILABLE');

    // Verify Row G isolated center open seat (G14 is available while surrounding G13 & G15 are occupied)
    const g13 = json.seats.find((s: any) => s.row === 'G' && s.number === 13);
    const g14 = json.seats.find((s: any) => s.row === 'G' && s.number === 14);
    const g15 = json.seats.find((s: any) => s.row === 'G' && s.number === 15);
    expect(g13.status).toBe('OCCUPIED');
    expect(g14.status).toBe('AVAILABLE');
    expect(g15.status).toBe('OCCUPIED');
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

  it('returns calibrated live AMC seatmap for Dune IMAX with Laser (146268911, Aud 3)', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=146268911&auditoriumId=tysons-aud-3-imax'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('146268911');
    expect(json.source).toBe('AMC_LIVE_SEATMAP');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(350);
    expect(json.availableSeats).toBe(63);
    expect(json.occupiedSeats).toBe(287);

    // Front rows A, B, C are available (59 seats)
    const frontRows = ['A', 'B', 'C'];
    const frontSeats = json.seats.filter((s: any) => frontRows.includes(s.row));
    expect(frontSeats.length).toBe(59);
    expect(frontSeats.every((s: any) => s.status === 'AVAILABLE')).toBe(true);

    // Key ADA seats D9, D12, N5, N15 are available
    const d9 = json.seats.find((s: any) => s.row === 'D' && s.number === 9);
    const d12 = json.seats.find((s: any) => s.row === 'D' && s.number === 12);
    const n5 = json.seats.find((s: any) => s.row === 'N' && s.number === 5);
    const n15 = json.seats.find((s: any) => s.row === 'N' && s.number === 15);
    expect(d9.status).toBe('AVAILABLE');
    expect(d12.status).toBe('AVAILABLE');
    expect(n5.status).toBe('AVAILABLE');
    expect(n15.status).toBe('AVAILABLE');

    // Prime seats in F-K center 9-19 are 100% occupied with drop probabilities
    const primeSeats = json.seats.filter((s: any) => s.is_prime);
    expect(primeSeats.length).toBeGreaterThan(0);
    expect(primeSeats.every((s: any) => s.status === 'OCCUPIED')).toBe(true);
    expect(primeSeats.every((s: any) => typeof s.drop_probability === 'number' && s.drop_probability > 0)).toBe(true);
  });

  it('returns calibrated live AMC seatmap for Dune Dolby Cinema (146268912, Aud 11)', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/seats/live?showtimeId=146268912&auditoriumId=tysons-aud-11-dolby'
    );
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.showtimeId).toBe('146268912');
    expect(json.source).toBe('AMC_LIVE_SEATMAP');
    expect(json.isLive).toBe(true);
    expect(json.totalSeats).toBe(262);
    expect(json.availableSeats).toBe(37);
    expect(json.occupiedSeats).toBe(225);

    // Row A: 26 available
    const rowA = json.seats.filter((s: any) => s.row === 'A');
    expect(rowA.length).toBe(26);
    expect(rowA.every((s: any) => s.status === 'AVAILABLE')).toBe(true);

    // Row B: 5 available (B3, B4, B6, B9, B18)
    const rowB = json.seats.filter((s: any) => s.row === 'B' && s.status === 'AVAILABLE').map((s: any) => s.number).sort((a: number, b: number) => a - b);
    expect(rowB).toEqual([3, 4, 6, 9, 18]);

    // Prime recliners in E-H center 8-19: 100% occupied with drop probabilities
    const primeSeats = json.seats.filter((s: any) => s.is_prime);
    expect(primeSeats.length).toBe(48);
    expect(primeSeats.every((s: any) => s.status === 'OCCUPIED')).toBe(true);
    expect(primeSeats.every((s: any) => typeof s.drop_probability === 'number' && s.drop_probability > 0)).toBe(true);
  });
});
