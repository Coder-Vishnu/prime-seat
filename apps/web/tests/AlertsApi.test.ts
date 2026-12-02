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
      userId: 'usr_vishnu_prime',
      showtimeId: '148588844',
      movieTitle: 'Behemoth',
      showtime: '3:15 PM',
      format: 'DOLBY_CINEMA',
      auditoriumName: 'Auditorium 9 Dolby Cinema',
      row: 'E',
      seatNumber: 9,
      isPrime: true,
      topic: 'prime-seat-tysons-vishnu',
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

    // Retrieve via GET /api/alerts?userId=usr_vishnu_prime
    const getReq = new NextRequest('http://localhost:3000/api/alerts?userId=usr_vishnu_prime');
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
      topic: 'prime-seat-tysons-vishnu',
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
});
