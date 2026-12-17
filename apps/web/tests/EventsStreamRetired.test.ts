// apps/web/tests/EventsStreamRetired.test.ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { GET } from '../src/app/api/events/stream/route';
import { useAuditoriumStream } from '../src/hooks/useAuditoriumStream';

describe('Retired SSE Stream & On-Demand Hydration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /api/events/stream returns 410 immediately instead of holding an infinite stream', async () => {
    const res = await GET();
    expect(res.status).toBe(410);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const json = await res.json();
    expect(json.error).toContain('retired');
  });

  it('useAuditoriumStream does not open EventSource or fetch /api/seats/live when showtimeId is empty', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const eventSourceSpy = vi.fn();
    const originalEventSource = globalThis.EventSource;
    // @ts-expect-error test spy replacement
    globalThis.EventSource = eventSourceSpy;

    try {
      const { result } = renderHook(() => useAuditoriumStream(''));
      expect(result.current.seats).toEqual([]);
      expect(result.current.isHydrating).toBe(false);
      expect(result.current.isConnected).toBe(false);
      expect(eventSourceSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.EventSource = originalEventSource;
    }
  });
});
