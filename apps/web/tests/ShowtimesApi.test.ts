// apps/web/tests/ShowtimesApi.test.ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { GET } from '../src/app/api/showtimes/route';
import * as redisLib from '@/lib/redis';

describe('Milestone 9.0 Task 2 Verification: Showtimes API Route', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns valid showtimes payload for AMC Tysons Corner 16', async () => {
    const req = new Request('http://localhost:3000/api/showtimes?date=2026-11-15');
    const res = await GET(req);

    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.theatreId).toBe('amc-tysons-16');
    expect(json.date).toBe('2026-11-15');
    expect(Array.isArray(json.movies)).toBe(true);
    expect(Array.isArray(json.showtimes)).toBe(true);
    expect(json.movies.length).toBeGreaterThan(0);
    expect(json.showtimes.length).toBeGreaterThan(0);

    // Verify all showtimes belong to Tysons
    const allTysons = json.showtimes.every((st: any) => st.theatreId === 'amc-tysons-16');
    expect(allTysons).toBe(true);

    // Verify formats are mapped
    const formats = new Set(json.showtimes.map((st: any) => st.format));
    expect(formats.has('DOLBY_CINEMA') || formats.has('IMAX_LASER')).toBe(true);
  });

  it('handles custom date queries gracefully', async () => {
    const req = new Request('http://localhost:3000/api/showtimes?date=2026-11-20');
    const res = await GET(req);

    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.theatreId).toBe('amc-tysons-16');
    expect(json.date).toBe('2026-11-20');
    expect(json.showtimes.length).toBeGreaterThan(0);
  });

  it('prefers live synced schedule from Redis when available for a date', async () => {
    vi.spyOn(redisLib, 'redisGet').mockResolvedValueOnce(
      JSON.stringify({
        date: '2026-12-24',
        lastUpdated: '2026-12-17T11:00:00Z',
        movies: [
          {
            id: 'avatar-fire-and-ash',
            title: 'Avatar: Fire and Ash',
            rating: 'PG-13',
            runtimeMinutes: 192,
            posterUrl: 'https://example.com/poster.jpg',
            genre: 'Sci-Fi / Adventure',
          },
        ],
        showtimes: [
          {
            id: '999000111',
            theatreId: 'amc-tysons-16',
            movieId: 'avatar-fire-and-ash',
            date: '2026-12-24',
            time: '7:00 PM',
            format: 'DOLBY_CINEMA',
            auditoriumId: 'tysons-aud-11-dolby',
            auditoriumName: 'Auditorium 11 (Dolby Cinema)',
            totalSeats: 262,
            availableSeats: 40,
            primeAvailableSeats: 4,
            checkoutUrl: 'https://www.amctheatres.com/showtimes/999000111',
          },
        ],
      })
    );

    const req = new Request('http://localhost:3000/api/showtimes?date=2026-12-24');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.isLive).toBe(true);
    expect(json.source).toBe('AMC_LIVE_API');
    expect(json.movies[0].id).toBe('avatar-fire-and-ash');
    expect(json.showtimes[0].id).toBe('999000111');
    expect(json.notice).toContain('2026-12-17');
  });
});
