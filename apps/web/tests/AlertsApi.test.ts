// apps/web/tests/AlertsApi.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST, DELETE } from '../src/app/api/alerts/route';

// In-memory Redis simulation for tests
const mockStore = new Map<string, any>();
const mockSets = new Map<string, Set<string>>();
const mockHashes = new Map<string, Map<string, string>>();

vi.mock('@/lib/redis', () => ({
  getRedisClient: vi.fn(),
  redisGet: vi.fn(async (key: string) => mockStore.get(key) || null),
  redisSet: vi.fn(async (key: string, val: string) => {
    mockStore.set(key, val);
    return true;
  }),
  redisDel: vi.fn(async (key: string) => {
    mockStore.delete(key);
    return true;
  }),
  redisSMembers: vi.fn(async (key: string) => {
    const s = mockSets.get(key);
    return s ? Array.from(s) : [];
  }),
  redisSAdd: vi.fn(async (key: string, member: string) => {
    if (!mockSets.has(key)) mockSets.set(key, new Set());
    mockSets.get(key)!.add(member);
    return true;
  }),
  redisSRem: vi.fn(async (key: string, member: string) => {
    if (mockSets.has(key)) mockSets.get(key)!.delete(member);
    return true;
  }),
  redisHGetAll: vi.fn(async (key: string) => {
    const m = mockHashes.get(key);
    if (!m) return {};
    const res: Record<string, string> = {};
    m.forEach((v, k) => {
      res[k] = v;
    });
    return res;
  }),
  redisHSet: vi.fn(async (key: string, field: string, val: string) => {
    if (!mockHashes.has(key)) mockHashes.set(key, new Map());
    mockHashes.get(key)!.set(field, val);
    return true;
  }),
  redisHDel: vi.fn(async (key: string, field: string) => {
    if (mockHashes.has(key)) mockHashes.get(key)!.delete(field);
    return true;
  }),
  redisPipeline: vi.fn(async () => null),
}));

describe('Task 2: Cloud Redis Persistent Alerts & User Association', () => {
  beforeEach(() => {
    mockStore.clear();
    mockSets.clear();
    mockHashes.clear();
  });

  it('saves an alert for a user via POST /api/alerts and registers watcher', async () => {
    const payload = {
      userId: 'usr_patron_prime',
      showtimeId: '148588844',
      movieTitle: 'Behemoth',
      showtime: '3:15 PM',
      format: 'DOLBY_CINEMA',
      auditoriumName: 'Auditorium 9 Dolby Cinema',
      row: 'E',
      seatNumber: 9,
      isPrime: true,
      topic: 'prime-seat-alerts',
    };

    const postReq = new NextRequest('http://localhost:3000/api/alerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const postRes = await POST(postReq);
    expect(postRes.status).toBe(200);
    const postJson = await postRes.json();

    expect(postJson.success).toBe(true);
    expect(postJson.count).toBe(1);
    expect(postJson.alerts[0].seatKey).toBe('E9');

    // Retrieve via GET /api/alerts?userId=usr_patron_prime
    const getReq = new NextRequest('http://localhost:3000/api/alerts?userId=usr_patron_prime');
    const getRes = await GET(getReq);
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();

    expect(getJson.success).toBe(true);
    expect(getJson.alerts.length).toBe(1);
    expect(getJson.alerts[0].movieTitle).toBe('Behemoth');
    expect(getJson.alerts[0].seatNumber).toBe(9);
    expect(getJson.alerts[0].status).toBe('ARMED');
  });

  it('deletes an alert via DELETE /api/alerts', async () => {
    // First save an alert
    const payload = {
      id: 'alert_test_1',
      userId: 'usr_test',
      showtimeId: '148737909',
      movieTitle: 'Elsinore',
      showtime: '4:20 PM',
      format: 'LASER',
      auditoriumName: 'Auditorium 4',
      row: 'E',
      seatNumber: 8,
      isPrime: true,
      topic: 'prime-seat-alerts',
    };

    const postReq = new NextRequest('http://localhost:3000/api/alerts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await POST(postReq);

    // Verify it exists
    let getReq = new NextRequest('http://localhost:3000/api/alerts?userId=usr_test');
    let getRes = await GET(getReq);
    let getJson = await getRes.json();
    expect(getJson.alerts.length).toBe(1);

    // Delete it
    const delReq = new NextRequest('http://localhost:3000/api/alerts', {
      method: 'DELETE',
      body: JSON.stringify({
        id: 'alert_test_1',
        userId: 'usr_test',
        showtimeId: '148737909',
        row: 'E',
        seatNumber: 8,
      }),
    });
    const delRes = await DELETE(delReq);
    expect(delRes.status).toBe(200);

    // Verify it is gone
    getReq = new NextRequest('http://localhost:3000/api/alerts?userId=usr_test');
    getRes = await GET(getReq);
    getJson = await getRes.json();
    expect(getJson.alerts.length).toBe(0);
  });

  it('formats ntfy notifications with movie, date, time, location, seats, and pair/group info', async () => {
    const { buildNtfyAlertPayload } = await import('../src/lib/ntfy');

    const pairPayload = buildNtfyAlertPayload({
      topic: 'prime-seat-test-topic',
      showtimeId: '145280219',
      movieTitle: 'Avengers: Doomsday',
      showDate: '2026-12-18',
      showTime: '6:30 PM',
      theatreName: 'AMC Tysons Corner 16',
      auditoriumName: 'Auditorium 11 (Dolby Cinema)',
      seatKeys: ['F10', 'F11'],
    });
    expect(pairPayload.title).toContain('PAIR (2 together) open: F10-F11');
    expect(pairPayload.title).toContain('Avengers: Doomsday');
    expect(pairPayload.message).toContain('Movie: Avengers: Doomsday');
    expect(pairPayload.message).toContain('Date: Fri, Dec 18, 2026');
    expect(pairPayload.message).toContain('Showtime: 6:30 PM');
    expect(pairPayload.message).toContain('Location: AMC Tysons Corner 16 · Auditorium 11 (Dolby Cinema)');
    expect(pairPayload.message).toContain('Side-by-Side Together: F10-F11 (PAIR (2 together))');
    expect(pairPayload.message).toContain('Seats Opened (2): F10, F11');

    const singlePayload = buildNtfyAlertPayload({
      topic: 'prime-seat-test-topic',
      showtimeId: '145280219',
      movieTitle: 'Avengers: Doomsday',
      showDate: '2026-12-18',
      showTime: '6:30 PM',
      theatreName: 'AMC Tysons Corner 16',
      auditoriumName: 'Auditorium 11 (Dolby Cinema)',
      seatKeys: ['E9'],
    });
    expect(singlePayload.title).toContain('Seat Open: E9 — Avengers: Doomsday');
    expect(singlePayload.message).toContain('Date: Fri, Dec 18, 2026');
    expect(singlePayload.message).toContain('Showtime: 6:30 PM');
    expect(singlePayload.message).toContain('Location: AMC Tysons Corner 16 · Auditorium 11 (Dolby Cinema)');
    expect(singlePayload.message).toContain('Seat Opened: E9');
  });

  it('supports bulk DELETE /api/alerts for a showtime group', async () => {
    const items = ['F10', 'F11', 'F12'].map((sk) => ({
      id: `alert_usr_bulk_145280219_${sk}`,
      userId: 'usr_bulk',
      showtimeId: '145280219',
      movieTitle: 'Avengers: Doomsday',
      showDate: '2026-12-18',
      showtime: '6:30 PM',
      format: 'DOLBY_CINEMA',
      auditoriumName: 'Auditorium 11 (Dolby Cinema)',
      row: 'F',
      seatNumber: Number(sk.slice(1)),
      isPrime: true,
    }));

    await POST(
      new NextRequest('http://localhost:3000/api/alerts', {
        method: 'POST',
        body: JSON.stringify(items),
      })
    );

    const bulkDelRes = await DELETE(
      new NextRequest('http://localhost:3000/api/alerts', {
        method: 'DELETE',
        body: JSON.stringify({
          items: items.map((i) => ({
            id: i.id,
            userId: i.userId,
            showtimeId: i.showtimeId,
            row: i.row,
            seatNumber: i.seatNumber,
          })),
        }),
      })
    );
    expect(bulkDelRes.status).toBe(200);
    const bulkDelJson = await bulkDelRes.json();
    expect(bulkDelJson.removedCount).toBe(3);

    const getRes = await GET(new NextRequest('http://localhost:3000/api/alerts?userId=usr_bulk'));
    const getJson = await getRes.json();
    expect(getJson.alerts.length).toBe(0);
  });

  it('suppresses single-seat and aisle-split immediate drops for CONSECUTIVE_GROUP while firing on 2+ adjacent seats', async () => {
    // Live seatmap: L7 is open, L8 & L9 are open across the aisle (cols 16 vs 9), E8 is open alone, E9 is occupied
    mockStore.set(
      'prime-seat:seats:145280219',
      JSON.stringify({
        totalSeats: 262,
        occupiedSeatKeys: ['E9'],
        seats: [
          { row: 'E', number: 8, grid_col: 17 },
          { row: 'E', number: 9, grid_col: 16 },
          { row: 'L', number: 8, grid_col: 16 },
          { row: 'L', number: 9, grid_col: 9 },
        ],
      })
    );

    const fetchSpy = vi.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    // 1. E8 (open) + E9 (occupied) in CONSECUTIVE_GROUP min=2 -> stays ARMED, 0 ntfy calls
    const singleOpenRes = await POST(
      new NextRequest('http://localhost:3000/api/alerts', {
        method: 'POST',
        body: JSON.stringify([
          {
            userId: 'usr_grp_1',
            showtimeId: '145280219',
            row: 'E',
            seatNumber: 8,
            alertMode: 'CONSECUTIVE_GROUP',
            minGroupSize: 2,
            groupId: 'grp_e',
          },
          {
            userId: 'usr_grp_1',
            showtimeId: '145280219',
            row: 'E',
            seatNumber: 9,
            alertMode: 'CONSECUTIVE_GROUP',
            minGroupSize: 2,
            groupId: 'grp_e',
          },
        ]),
      })
    );
    const singleOpenJson = await singleOpenRes.json();
    expect(singleOpenJson.alerts.every((a: any) => a.status === 'ARMED')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. L8 & L9 both open across an aisle -> still ARMED, 0 ntfy calls
    const aisleRes = await POST(
      new NextRequest('http://localhost:3000/api/alerts', {
        method: 'POST',
        body: JSON.stringify([
          {
            userId: 'usr_grp_2',
            showtimeId: '145280219',
            row: 'L',
            seatNumber: 8,
            alertMode: 'CONSECUTIVE_GROUP',
            minGroupSize: 2,
            groupId: 'grp_l',
          },
          {
            userId: 'usr_grp_2',
            showtimeId: '145280219',
            row: 'L',
            seatNumber: 9,
            alertMode: 'CONSECUTIVE_GROUP',
            minGroupSize: 2,
            groupId: 'grp_l',
          },
        ]),
      })
    );
    const aisleJson = await aisleRes.json();
    expect(aisleJson.alerts.every((a: any) => a.status === 'ARMED')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 3. E8 + E9 both open (E9 no longer occupied) -> DROPPED & ntfy triggered once
    mockStore.set(
      'prime-seat:seats:145280219',
      JSON.stringify({
        totalSeats: 262,
        occupiedSeatKeys: ['E10'],
        seats: [
          { row: 'E', number: 8, grid_col: 17 },
          { row: 'E', number: 9, grid_col: 16 },
        ],
      })
    );
    const matchRes = await POST(
      new NextRequest('http://localhost:3000/api/alerts', {
        method: 'POST',
        body: JSON.stringify([
          {
            userId: 'usr_grp_3',
            showtimeId: '145280219',
            row: 'E',
            seatNumber: 8,
            alertMode: 'CONSECUTIVE_GROUP',
            minGroupSize: 2,
            groupId: 'grp_e_match',
          },
          {
            userId: 'usr_grp_3',
            showtimeId: '145280219',
            row: 'E',
            seatNumber: 9,
            alertMode: 'CONSECUTIVE_GROUP',
            minGroupSize: 2,
            groupId: 'grp_e_match',
          },
        ]),
      })
    );
    const matchJson = await matchRes.json();
    expect(matchJson.alerts.every((a: any) => a.status === 'DROPPED')).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const sentBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(sentBody.title).toContain('CONSECUTIVE 2+ MATCH');
    fetchSpy.mockRestore();
  });
});
