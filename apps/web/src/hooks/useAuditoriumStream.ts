// apps/web/src/hooks/useAuditoriumStream.ts
import { useState, useEffect } from 'react';

export type SeatStatusType = 'AVAILABLE' | 'OCCUPIED' | 'BLOCKED';

export interface SeatData {
  row: string;
  number: number;
  status: SeatStatusType;
  seat_type: string;
  is_prime: boolean;
  drop_probability?: number;
  grid_row?: number;
  grid_col?: number;
}

export interface DropEventPayload {
  showtime_id: string;
  movie_title: string;
  seat: SeatData;
  drop_probability: number;
  timestamp: string;
  checkout_url: string;
}

export interface SnapshotInitPayload {
  showtime_id: string;
  seats: SeatData[];
}

export type SSEEventMessage =
  | { event: 'SEAT_DROP'; data: DropEventPayload }
  | { event: 'SNAPSHOT_INIT'; data: SnapshotInitPayload };

export function calculateBackoffMs(retryCount: number): number {
  return Math.min(1000 * Math.pow(2, retryCount), 16000);
}

export function useAuditoriumStream(showtimeId: string, auditoriumId?: string) {
  const [seats, setSeats] = useState<SeatData[]>([]);
  const latestDrop = null as DropEventPayload | null;
  const [isHydrating, setIsHydrating] = useState<boolean>(false);
  const [liveMetadata, setLiveMetadata] = useState<{
    isLive: boolean;
    source: string;
    totalSeats?: number;
    occupiedSeats?: number;
    availableSeats?: number;
    auditoriumName?: string;
    churnModel?: string;
  } | null>(null);

  // 1. Hydrate live AMC seatmap on selection with automatic polling until live
  useEffect(() => {
    if (!showtimeId || process.env.NODE_ENV === 'test' || typeof window === 'undefined') {
      setSeats([]);
      setLiveMetadata(null);
      setIsHydrating(false);
      return;
    }

    let active = true;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let pollCount = 0;
    const MAX_POLLS = 14; // Poll up to 14 times (~21s total so live daemon scrape completes)

    setIsHydrating(true);

    const params = new URLSearchParams({
      showtimeId,
      auditoriumId: auditoriumId || 'tysons-aud-11-dolby',
    });

    const fetchLiveSeats = () => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        setIsHydrating(false);
        return;
      }

      fetch(`/api/seats/live?${params.toString()}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (!active || !data) {
            if (active) setIsHydrating(false);
            return;
          }
          if (Array.isArray(data.seats) && data.seats.length > 0) {
            setSeats(data.seats);
            setLiveMetadata({
              isLive: Boolean(data.isLive),
              source: data.source,
              totalSeats: data.totalSeats,
              occupiedSeats: data.occupiedSeats,
              availableSeats: data.availableSeats,
              auditoriumName: data.auditoriumName,
              churnModel: data.churnModel,
            });
          }

          // Continue polling every 1.5s until fresh live daemon data arrives or timeout
          if ((!data.isLive || data.queuedRefresh) && pollCount < MAX_POLLS) {
            pollCount++;
            pollTimer = setTimeout(fetchLiveSeats, 1500);
          } else {
            setIsHydrating(false);
          }
        })
        .catch((err) => {
          console.warn('[useAuditoriumStream] Hydration error:', err);
          if (active) setIsHydrating(false);
        });
    };

    fetchLiveSeats();

    return () => {
      active = false;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [showtimeId, auditoriumId]);

  return {
    seats,
    setSeats,
    latestDrop,
    isConnected: Boolean(liveMetadata?.isLive),
    isHydrating,
    liveMetadata,
  };
}
