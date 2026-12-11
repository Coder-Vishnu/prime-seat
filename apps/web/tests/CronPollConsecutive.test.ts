// apps/web/tests/CronPollConsecutive.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET } from '../src/app/api/cron/poll/route';

const mockStore = new Map<string, string>();
const mockHashes = new Map<string, Map<string, string>>();

vi.mock('@/lib/redis', () => ({
  redisGet: vi.fn(async (key: string) => mockStore.get(key) ?? null),
  redisSet: vi.fn(async (key: string, val: string) => {
    mockStore.set(key, val);
    return true;
  }),
  redisHGetAll: vi.fn(async (key: string) => {
    const m = mockHashes.get(key);
    if (!m) return {};
    const out: Record<string, string> = {};
    m.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }),
}));

describe('Cron Poll Consecutive Group Filtering', () => {
  beforeEach(() => {
    mockStore.clear();
    mockHashes.clear();
    vi.restoreAllMocks();
  });

  it('suppresses isolated seats for CONSECUTIVE_GROUP and dispatches once 2+ adjacent seats open', async () => {
    const showtimeId = 'st-tysons-dune2-dolby-1400';
    const watchers = new Map<string, string>();
    for (const sk of ['E8', 'E9', 'L8', 'L9']) {
      const alertId = `alert_usr_poll_${showtimeId}_${sk}`;
      mockStore.set(
        `prime-seat:alert:${alertId}`,
        JSON.stringify({
          id: alertId,
          userId: 'usr_poll',
          showtimeId,
          movieTitle: 'Dune: Part Two',
          row: sk[0],
          seatNumber: Number(sk.slice(1)),
          seatKey: sk,
          status: 'ARMED',
          topic: 'prime-seat-poll-test',
          alertMode: 'CONSECUTIVE_GROUP',
          minGroupSize: 2,
          groupId: 'grp_poll',
        })
      );
      watchers.set(
        sk,
        JSON.stringify({
          alertId,
          topic: 'prime-seat-poll-test',
          userId: 'usr_poll',
          alertMode: 'CONSECUTIVE_GROUP',
          minGroupSize: 2,
          groupId: 'grp_poll',
        })
      );
    }
    mockHashes.set(`prime-seat:watchers:${showtimeId}`, watchers);

    const fetchSpy = vi
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'ntfy_1' }), { status: 200 }));

    // 1. Only E8 + aisle-separated L8/L9 are open (E9 is occupied) -> suppressed, 0 dispatches
    mockStore.set(
      `prime-seat:seats:${showtimeId}`,
      JSON.stringify({
        totalSeats: 262,
        occupiedSeatKeys: ['E9'],
        availableSeatKeys: ['E8', 'L8', 'L9'],
      })
    );
    const res1 = await GET(new Request('http://localhost:3000/api/cron/poll'));
    const json1 = await res1.json();
    expect(json1.dispatches).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Now both E8 and E9 are open -> dispatches CONSECUTIVE 2+ MATCH
    mockStore.set(
      `prime-seat:seats:${showtimeId}`,
      JSON.stringify({
        totalSeats: 262,
        occupiedSeatKeys: ['E10'],
        availableSeatKeys: ['E8', 'E9'],
      })
    );
    const res2 = await GET(new Request('http://localhost:3000/api/cron/poll'));
    const json2 = await res2.json();
    expect(json2.dispatches).toHaveLength(1);
    expect(json2.dispatches[0].seatKey).toBe('E8, E9');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body.title).toContain('CONSECUTIVE 2+ MATCH');
    fetchSpy.mockRestore();
  });
});
