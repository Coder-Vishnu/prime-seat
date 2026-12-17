// apps/web/src/app/page.tsx
// Task 1 (9.0): Scoped to AMC Tysons Corner 16 only. App opens at CALENDAR stage.
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { TheatreSearch } from '../components/TheatreSearch';
import { CalendarPicker } from '../components/CalendarPicker';
import { ShowtimeSchedule } from '../components/ShowtimeSchedule';
import { AuditoriumCanvas } from '../components/AuditoriumCanvas';
import { SeatAlertModal, saveAlert, removeAlert } from '../components/SeatAlertModal';
import { TYSONS_THEATRE } from '../data/theatres';
import { Movie, Showtime, getMovies, getMovieById, getShowtimes } from '../data/showtimes';
import tysonsDb from '../data/tysons_schedule_db.json';
import { getAuditoriumLayout } from '../data/auditoriums';
import { useAuditoriumStream, SeatData } from '../hooks/useAuditoriumStream';
import { useDesktopNotification } from '../hooks/useDesktopNotification';
import { useUser } from '../context/UserContext';
import { UserAccountModal } from '../components/UserAccountModal';
import { SavedAlertsDrawer, ShowtimeAlertGroup } from '../components/SavedAlertsDrawer';
import { AlertRecord } from './api/alerts/route';

function inferAuditoriumIdFromLabel(auditoriumName?: string, format?: string): string {
  const nameLower = (auditoriumName || '').toLowerCase();
  const fmtUpper = (format || '').toUpperCase();
  if (nameLower.includes('auditorium 9') || nameLower.includes('aud 9')) return 'tysons-aud-9-dolby';
  if (nameLower.includes('auditorium 11') || nameLower.includes('aud 11') || fmtUpper === 'DOLBY_CINEMA') {
    return 'tysons-aud-11-dolby';
  }
  if (nameLower.includes('auditorium 3') || fmtUpper === 'IMAX_LASER') return 'tysons-aud-3-imax';
  if (nameLower.includes('auditorium 2') || fmtUpper === '4DX') return 'tysons-aud-2-4dx';
  if (nameLower.includes('auditorium 1') || fmtUpper === 'PRIME') return 'tysons-aud-1-prime';
  if (nameLower.includes('auditorium 4')) return 'tysons-aud-4-laser';
  if (nameLower.includes('auditorium 6')) return 'tysons-aud-6-laser';
  if (nameLower.includes('auditorium 15')) return 'tysons-aud-15-laser';
  return 'tysons-aud-11-dolby';
}

function hydrateSeatsFromAlertRecords(records: AlertRecord[], layoutSeats: SeatData[]): SeatData[] {
  const byKey = new Map<string, SeatData>();
  layoutSeats.forEach((s) => byKey.set(`${s.row}${s.number}`, s));

  const seen = new Set<string>();
  const hydrated: SeatData[] = [];
  for (const rec of records) {
    const key = `${rec.row}${rec.seatNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const matched = byKey.get(key);
    if (matched) {
      hydrated.push(matched);
    } else {
      hydrated.push({
        row: rec.row,
        number: rec.seatNumber,
        status: rec.status === 'DROPPED' ? 'AVAILABLE' : 'OCCUPIED',
        seat_type: 'Recliner',
        is_prime: Boolean(rec.isPrime),
        drop_probability: rec.dropProbability,
      });
    }
  }
  hydrated.sort((a, b) => (a.row !== b.row ? a.row.localeCompare(b.row) : a.number - b.number));
  return hydrated;
}

// Stage 1 (THEATRES) is retired — Prime Seat is Tysons-only.
export type BookingStage = 'CALENDAR' | 'SHOWTIMES' | 'SEATMAP';

// Today's date in YYYY-MM-DD
function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function Home() {
  const [stage, setStage] = useState<BookingStage>('CALENDAR');

  // Tysons is always the fixed venue — no selection needed
  const selectedTheatre = TYSONS_THEATRE;

  const [selectedDate, setSelectedDate] = useState<string>(todayStr());
  const [selectedMovie, setSelectedMovie] = useState<Movie | null>(null);
  const [selectedShowtime, setSelectedShowtime] = useState<Showtime | null>(null);

  // Seatmap interaction state
  const [heatmapMode, setHeatmapMode] = useState<boolean>(false);
  const [selectedSeat, setSelectedSeat] = useState<SeatData | null>(null);
  const [selectedSeats, setSelectedSeats] = useState<SeatData[]>([]);
  const [watchedSeats, setWatchedSeats] = useState<SeatData[]>([]);
  const [savedShowtimeAlerts, setSavedShowtimeAlerts] = useState<AlertRecord[]>([]);
  const [watchlistAlertMode, setWatchlistAlertMode] = useState<'ANY_SEAT' | 'CONSECUTIVE_GROUP'>('ANY_SEAT');
  const [watchlistMinGroupSize, setWatchlistMinGroupSize] = useState<number>(2);
  const [isSavingWatchlist, setIsSavingWatchlist] = useState<boolean>(false);
  const [watchlistToast, setWatchlistToast] = useState<string | null>(null);
  const hydratedShowtimeSelectionRef = useRef<string | null>(null);
  const [isAlertModalOpen, setIsAlertModalOpen] = useState<boolean>(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState<boolean>(false);
  const [isAlertsDrawerOpen, setIsAlertsDrawerOpen] = useState<boolean>(false);
  const [activeAlertCount, setActiveAlertCount] = useState<number>(0);
  const { user } = useUser();

  const refreshAlertCount = useCallback(() => {
    if (!user?.id) return;
    fetch(`/api/alerts?userId=${encodeURIComponent(user.id)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.success && Array.isArray(data.alerts)) {
          setActiveAlertCount(data.alerts.length);
        }
      })
      .catch(() => {});
  }, [user?.id]);

  useEffect(() => {
    refreshAlertCount();
  }, [refreshAlertCount]);

  // Active auditorium layout and streaming hook
  const activeAuditorium = getAuditoriumLayout(
    selectedShowtime?.auditoriumId || 'tysons-aud-11-dolby'
  );

  const streamId = stage === 'SEATMAP' && selectedShowtime?.id ? selectedShowtime.id : '';
  const {
    seats: streamSeats,
    latestDrop,
    isConnected,
    isHydrating,
    liveMetadata,
  } = useAuditoriumStream(streamId, selectedShowtime?.auditoriumId);
  const { permission, requestPermission, playChime } = useDesktopNotification();

  const [pushToast, setPushToast] = useState<string | null>(null);

  const handleTestPhonePush = async () => {
    try {
      setPushToast('Sending test push to phone & watch...');
      const targetTopic = user?.topic || process.env.NEXT_PUBLIC_NTFY_TOPIC || 'prime-seat-alerts';
      const res = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: targetTopic,
          movieTitle: selectedMovie?.title || 'The Cat in the Hat',
          row: 'E',
          seatNumber: 8,
          auditorium: activeAuditorium.name,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setPushToast(`⚡ Push alert sent! View on phone or at ${data.viewUrl}`);
      } else {
        setPushToast(`Push error: ${data.error}`);
      }
    } catch {
      setPushToast('Failed to reach notification service');
    }
    setTimeout(() => setPushToast(null), 5000);
  };

  const activeSeats = streamSeats.length > 0 ? streamSeats : activeAuditorium.seats;

  // Load any existing Cloud Redis alerts for the active showtime onto the seatmap
  const loadShowtimeSavedAlerts = useCallback(
    async (showtimeId: string, seatPool: SeatData[], applySelection: boolean) => {
      if (!user?.id || !showtimeId) return;
      try {
        const res = await fetch(
          `/api/alerts?userId=${encodeURIComponent(user.id)}&showtimeId=${encodeURIComponent(showtimeId)}`
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data?.success && Array.isArray(data.alerts)) {
          const list = data.alerts as AlertRecord[];
          setSavedShowtimeAlerts(list);
          const consecutiveAlert = list.find((a) => a.alertMode === 'CONSECUTIVE_GROUP');
          setWatchlistAlertMode(consecutiveAlert ? 'CONSECUTIVE_GROUP' : 'ANY_SEAT');
          setWatchlistMinGroupSize(
            consecutiveAlert ? Math.max(2, Number(consecutiveAlert.minGroupSize) || 2) : 2
          );
          if (applySelection && list.length > 0) {
            const hydrated = hydrateSeatsFromAlertRecords(list, seatPool);
            setSelectedSeats(hydrated);
            setWatchedSeats(hydrated);
            hydratedShowtimeSelectionRef.current = showtimeId;
          }
        }
      } catch {
        // Ignore network errors in test/offline environments
      }
    },
    [user?.id]
  );

  useEffect(() => {
    if (stage !== 'SEATMAP' || !selectedShowtime?.id || !user?.id) return;
    if (hydratedShowtimeSelectionRef.current === selectedShowtime.id) return;
    hydratedShowtimeSelectionRef.current = selectedShowtime.id;
    loadShowtimeSavedAlerts(selectedShowtime.id, activeAuditorium.seats, true);
  }, [stage, selectedShowtime?.id, user?.id, activeAuditorium.seats, loadShowtimeSavedAlerts]);

  // Refresh selected seats' live status/dropProbability once streamSeats hydrate without clobbering edits
  useEffect(() => {
    if (streamSeats.length === 0) return;
    const byKey = new Map<string, SeatData>();
    streamSeats.forEach((s) => byKey.set(`${s.row}${s.number}`, s));
    setSelectedSeats((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((s) => {
        const fresh = byKey.get(`${s.row}${s.number}`);
        if (
          fresh &&
          (fresh.status !== s.status ||
            fresh.drop_probability !== s.drop_probability ||
            fresh.grid_row !== s.grid_row)
        ) {
          changed = true;
          return fresh;
        }
        return s;
      });
      return changed ? next : prev;
    });
  }, [streamSeats]);

  // Diff between existing saved Redis alerts and current selectedSeats on the seatmap
  const savedAlertKeySet = useMemo(
    () => new Set(savedShowtimeAlerts.map((a) => `${a.row}${a.seatNumber}`)),
    [savedShowtimeAlerts]
  );
  const selectedSeatKeySet = useMemo(
    () => new Set(selectedSeats.map((s) => `${s.row}${s.number}`)),
    [selectedSeats]
  );
  const addedWatchlistSeats = useMemo(
    () => selectedSeats.filter((s) => !savedAlertKeySet.has(`${s.row}${s.number}`)),
    [selectedSeats, savedAlertKeySet]
  );
  const removedWatchlistAlerts = useMemo(
    () => savedShowtimeAlerts.filter((a) => !selectedSeatKeySet.has(`${a.row}${a.seatNumber}`)),
    [savedShowtimeAlerts, selectedSeatKeySet]
  );
  const isEditingSavedAlert = savedShowtimeAlerts.length > 0;
  const savedConsecutiveAlert = useMemo(
    () => savedShowtimeAlerts.find((a) => a.alertMode === 'CONSECUTIVE_GROUP'),
    [savedShowtimeAlerts]
  );
  const savedWatchlistMode: 'ANY_SEAT' | 'CONSECUTIVE_GROUP' = savedConsecutiveAlert
    ? 'CONSECUTIVE_GROUP'
    : 'ANY_SEAT';
  const savedWatchlistMinSize = savedConsecutiveAlert
    ? Math.max(2, Number(savedConsecutiveAlert.minGroupSize) || 2)
    : 2;
  const hasAlertModeChanged =
    isEditingSavedAlert &&
    selectedSeats.length > 0 &&
    (watchlistAlertMode !== savedWatchlistMode ||
      (watchlistAlertMode === 'CONSECUTIVE_GROUP' &&
        watchlistMinGroupSize !== savedWatchlistMinSize));
  const hasUnsavedWatchlistChanges =
    isEditingSavedAlert &&
    (addedWatchlistSeats.length > 0 || removedWatchlistAlerts.length > 0 || hasAlertModeChanged);

  // Pipeline handlers
  const handleSelectDate = (dateStr: string) => {
    setSelectedDate(dateStr);
    setSelectedSeats([]);
    setWatchedSeats([]);
    setSavedShowtimeAlerts([]);
    setWatchlistAlertMode('ANY_SEAT');
    setWatchlistMinGroupSize(2);
    hydratedShowtimeSelectionRef.current = null;
    setSelectedSeat(null);
    setStage('SHOWTIMES');
  };

  const handleSelectShowtime = (showtime: Showtime, movie: Movie) => {
    setSelectedShowtime(showtime);
    setSelectedMovie(movie);
    setSelectedSeats([]);
    setWatchedSeats([]);
    setSavedShowtimeAlerts([]);
    setWatchlistAlertMode('ANY_SEAT');
    setWatchlistMinGroupSize(2);
    hydratedShowtimeSelectionRef.current = null;
    setSelectedSeat(null);
    setWatchlistToast(null);
    setStage('SEATMAP');
  };

  const handleOpenSavedShowtime = (showtimeId: string, group?: ShowtimeAlertGroup) => {
    let matchedShowtime: Showtime | undefined = getShowtimes().find((s) => s.id === showtimeId);
    if (!matchedShowtime && tysonsDb && (tysonsDb as any).dates) {
      for (const [dStr, list] of Object.entries((tysonsDb as any).dates as Record<string, any[]>)) {
        const found = list.find((s) => String(s.id) === String(showtimeId));
        if (found) {
          matchedShowtime = { ...found, date: found.date || dStr } as Showtime;
          break;
        }
      }
    }

    const fallbackAudId = inferAuditoriumIdFromLabel(group?.auditoriumName, group?.format);
    const resolvedShowtime: Showtime = matchedShowtime || {
      id: showtimeId,
      theatreId: selectedTheatre.id,
      movieId: 'saved-showtime',
      date: group?.showDateRaw || selectedDate || todayStr(),
      time: group?.showtime || '7:00 PM',
      format: (group?.format as Showtime['format']) || 'DOLBY_CINEMA',
      auditoriumId: fallbackAudId,
      auditoriumName: group?.auditoriumName || getAuditoriumLayout(fallbackAudId).name,
      totalSeats: getAuditoriumLayout(fallbackAudId).totalPhysicalCapacity,
      availableSeats: 0,
      primeAvailableSeats: 0,
      checkoutUrl: `https://www.amctheatres.com/showtimes/${showtimeId}/seats`,
    };

    const resolvedMovie: Movie =
      getMovieById(resolvedShowtime.movieId) ||
      ((tysonsDb as any).movies?.find((m: any) => m.id === resolvedShowtime.movieId) as Movie | undefined) ||
      getMovies()[0] || {
        id: resolvedShowtime.movieId,
        title: group?.movieTitle || 'Featured Movie',
        genre: 'Feature Film',
        runtime: '2h 15m',
        rating: 'PG-13',
        synopsis: '',
        posterColor: '#38bdf8',
      };

    const targetLayout = getAuditoriumLayout(resolvedShowtime.auditoriumId);
    const groupAlerts = group?.alerts || [];
    const hydrated = hydrateSeatsFromAlertRecords(groupAlerts, targetLayout.seats);
    const consecutiveAlert = groupAlerts.find((a) => a.alertMode === 'CONSECUTIVE_GROUP');

    hydratedShowtimeSelectionRef.current = showtimeId;
    setSelectedDate(resolvedShowtime.date);
    setSelectedMovie(resolvedMovie);
    setSelectedShowtime(resolvedShowtime);
    setSavedShowtimeAlerts(groupAlerts);
    setWatchlistAlertMode(consecutiveAlert ? 'CONSECUTIVE_GROUP' : 'ANY_SEAT');
    setWatchlistMinGroupSize(
      consecutiveAlert ? Math.max(2, Number(consecutiveAlert.minGroupSize) || 2) : 2
    );
    setSelectedSeats(hydrated);
    setWatchedSeats(hydrated);
    setSelectedSeat(null);
    setWatchlistToast(null);
    setStage('SEATMAP');

    // Also sync fresh Redis records for this showtime in the background
    if (groupAlerts.length === 0) {
      hydratedShowtimeSelectionRef.current = null;
    } else {
      loadShowtimeSavedAlerts(showtimeId, targetLayout.seats, false);
    }
  };

  const handleSaveWatchlistChanges = async () => {
    if (!selectedShowtime || isSavingWatchlist) return;
    const currentUserId = user?.id || 'usr_guest';
    const currentTopic = user?.topic || process.env.NEXT_PUBLIC_NTFY_TOPIC || 'prime-seat-alerts';
    setIsSavingWatchlist(true);
    setWatchlistToast('Syncing updated showtime watchlist to Cloud Redis...');

    try {
      if (removedWatchlistAlerts.length > 0) {
        removedWatchlistAlerts.forEach((a) => removeAlert(a.showtimeId, a.row, a.seatNumber));
        const delRes = await fetch('/api/alerts', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: removedWatchlistAlerts.map((a) => ({
              id: a.id,
              userId: a.userId || currentUserId,
              showtimeId: a.showtimeId,
              row: a.row,
              seatNumber: a.seatNumber,
            })),
          }),
        });
        if (!delRes.ok) {
          setWatchlistToast('⚠ Failed to remove unselected seats from Cloud Redis.');
          return;
        }
      }

      let newlySaved: AlertRecord[] = [];
      const seatsToUpsert = hasAlertModeChanged ? selectedSeats : addedWatchlistSeats;
      const effectiveMode: 'ANY_SEAT' | 'CONSECUTIVE_GROUP' =
        selectedSeats.length > 1 ? watchlistAlertMode : 'ANY_SEAT';
      const effectiveMinGroupSize =
        effectiveMode === 'CONSECUTIVE_GROUP' ? Math.max(2, watchlistMinGroupSize) : undefined;
      const effectiveGroupId =
        effectiveMode === 'CONSECUTIVE_GROUP'
          ? `grp_${currentUserId}_${selectedShowtime.id}`
          : undefined;

      if (seatsToUpsert.length > 0) {
        const recordsPayload = seatsToUpsert.map((s) => {
          saveAlert({
            id: `${selectedShowtime.id}-${s.row}-${s.number}`,
            showtimeId: selectedShowtime.id,
            movieTitle: selectedMovie?.title || 'Feature Movie',
            showDate: selectedShowtime.date,
            showtime: selectedShowtime.time,
            format: selectedShowtime.format,
            theatreName: selectedTheatre.name,
            auditoriumName: activeAuditorium.name || selectedShowtime.auditoriumName,
            row: s.row,
            seatNumber: s.number,
            isPrime: s.is_prime,
            dropProbability: s.drop_probability,
            alertMode: effectiveMode,
            ...(effectiveMinGroupSize !== undefined ? { minGroupSize: effectiveMinGroupSize } : {}),
            ...(effectiveGroupId ? { groupId: effectiveGroupId } : {}),
            createdAt: new Date().toISOString(),
          });
          return {
            id: `alert_${currentUserId}_${selectedShowtime.id}_${s.row}${s.number}`,
            userId: currentUserId,
            showtimeId: selectedShowtime.id,
            movieTitle: selectedMovie?.title || 'Feature Movie',
            showDate: selectedShowtime.date,
            showtime: selectedShowtime.time,
            format: selectedShowtime.format,
            theatreName: selectedTheatre.name,
            auditoriumName: activeAuditorium.name || selectedShowtime.auditoriumName,
            row: s.row,
            seatNumber: s.number,
            isPrime: s.is_prime,
            dropProbability: s.drop_probability,
            status: 'ARMED',
            topic: currentTopic,
            alertMode: effectiveMode,
            ...(effectiveMinGroupSize !== undefined ? { minGroupSize: effectiveMinGroupSize } : {}),
            ...(effectiveGroupId ? { groupId: effectiveGroupId } : {}),
            createdAt: new Date().toISOString(),
          };
        });

        const postRes = await fetch('/api/alerts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(recordsPayload),
        });
        const postJson = await postRes.json().catch(() => null);
        if (!postRes.ok || !postJson?.success) {
          setWatchlistToast('⚠ Failed to save newly added seats to Cloud Redis.');
          return;
        }
        newlySaved = Array.isArray(postJson.alerts) ? postJson.alerts : [];
      }

      const removedIds = new Set(removedWatchlistAlerts.map((a) => a.id));
      const upsertedIds = new Set(newlySaved.map((a) => a.id));
      const updatedSaved = [
        ...savedShowtimeAlerts.filter((a) => !removedIds.has(a.id) && !upsertedIds.has(a.id)),
        ...newlySaved,
      ];
      setSavedShowtimeAlerts(updatedSaved);
      setWatchedSeats(selectedSeats);
      refreshAlertCount();
      setWatchlistToast(
        updatedSaved.length === 0
          ? '✓ Disarmed all alerts for this showtime.'
          : `✓ Showtime alert updated (+${addedWatchlistSeats.length} / -${removedWatchlistAlerts.length}, ${updatedSaved.length} armed).`
      );
      setTimeout(() => setWatchlistToast(null), 4000);
    } catch {
      setWatchlistToast('⚠ Network error updating showtime watchlist.');
    } finally {
      setIsSavingWatchlist(false);
    }
  };

  const handleRevertWatchlistChanges = () => {
    const restored = hydrateSeatsFromAlertRecords(savedShowtimeAlerts, activeSeats);
    setSelectedSeats(restored);
    setWatchlistAlertMode(savedWatchlistMode);
    setWatchlistMinGroupSize(savedWatchlistMinSize);
    setSelectedSeat(null);
    setWatchlistToast('Reverted seat selection to saved Cloud Redis watchlist.');
    setTimeout(() => setWatchlistToast(null), 2500);
  };

  const handleSeatClick = (seat: SeatData) => {
    setSelectedSeats((prev) => {
      const exists = prev.some((s) => s.row === seat.row && s.number === seat.number);
      if (exists) {
        const next = prev.filter((s) => !(s.row === seat.row && s.number === seat.number));
        setSelectedSeat(next.length > 0 ? next[next.length - 1] : null);
        return next;
      } else {
        setSelectedSeat(seat);
        return [...prev, seat];
      }
    });
  };

  const handleSeatToggle = (seat: SeatData) => {
    handleSeatClick(seat);
  };

  const handleSelectPrimeBox = () => {
    const primes = activeSeats.filter((s) => s.is_prime);
    const toSelect = primes.slice(0, 4);
    setSelectedSeats(toSelect);
    if (toSelect[0]) setSelectedSeat(toSelect[0]);
  };

  // Combined drop probability: 1 - product(1 - p_i)
  const combinedDropProb = selectedSeats.reduce((acc, s) => {
    const p = s.drop_probability !== undefined ? s.drop_probability : 0.35;
    return acc * (1 - p);
  }, 1);
  const effectiveCombinedProb = selectedSeats.length > 0 ? Math.min(1 - combinedDropProb, 0.99) : 0;

  // Check if latest drop matches any seat in the monitored watchlist pool
  const monitoredPool = watchedSeats.length > 0 ? watchedSeats : selectedSeats;
  const isTargetDrop = Boolean(
    latestDrop &&
      monitoredPool.some(
        (s) => s.row === latestDrop.seat.row && s.number === latestDrop.seat.number
      )
  );

  const handleBack = () => {
    if (stage === 'SEATMAP') {
      setStage('SHOWTIMES');
      setSelectedSeat(null);
      setSelectedSeats([]);
    } else if (stage === 'SHOWTIMES') {
      setStage('CALENDAR');
    }
  };

  return (
    <main className="min-h-screen bg-[#0a0a0a] text-neutral-100 flex flex-col items-center py-6 px-4 sm:px-6">
      {/* Top Brand Header */}
      <header className="w-full max-w-5xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-800">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              PRIME <span className="text-sky-400">SEAT</span>
            </h1>
            <span className="text-xs px-2.5 py-0.5 rounded font-mono font-bold bg-neutral-800 text-neutral-300 border border-neutral-700">
              v12.0.1.4
            </span>
          </div>
          <p className="text-xs text-neutral-400 mt-1">
            AMC Tysons Corner 16 · PLF Seat Reclamation Engine
          </p>
        </div>

        {/* Live SSE, Patron Account, Saved Alerts & Push Indicators */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Saved Alerts Dashboard Drawer Button */}
          <button
            onClick={() => setIsAlertsDrawerOpen(true)}
            title="View Active Saved Alerts Dashboard"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-semibold transition shadow-sm"
            data-testid="saved-alerts-btn"
          >
            <span>🔔 Saved Alerts</span>
            <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-black text-[10px] font-bold">
              {activeAlertCount}
            </span>
          </button>

          {/* Patron Account Profile Button */}
          <button
            onClick={() => setIsAccountModalOpen(true)}
            title="Manage Patron Account & Cross-Device Sync"
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-700 bg-neutral-800/90 hover:bg-neutral-700 text-xs text-white transition shadow-sm"
            data-testid="patron-account-btn"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-semibold">{user ? user.handle : 'Sign In'}</span>
            {user?.isVip && (
              <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                VIP
              </span>
            )}
          </button>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-800 bg-neutral-900/80 text-xs">
            <span
              className={`w-2 h-2 rounded-full ${
                isHydrating
                  ? 'bg-sky-400 animate-pulse'
                  : isConnected
                  ? 'bg-emerald-400 animate-pulse'
                  : 'bg-emerald-400/70'
              }`}
            />
            <span className="font-mono text-neutral-300">
              {isHydrating ? 'SYNCING SEATS' : isConnected ? 'LIVE SYNCED' : 'CLOUD ARMED'}
            </span>
          </div>

          {permission !== 'granted' && (
            <button
              onClick={() => requestPermission()}
              className="text-xs px-3 py-1.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-500/40 hover:bg-sky-500/30 transition font-medium"
            >
              Notifications
            </button>
          )}

          <button
            onClick={() => playChime()}
            title="Test acoustic chime"
            className="text-xs px-2.5 py-1.5 rounded-lg bg-neutral-800 border border-neutral-700 text-neutral-300 hover:text-white transition"
          >
            🔔 Chime
          </button>

          <button
            onClick={handleTestPhonePush}
            title="Send test push notification to iPhone & Apple Watch"
            className="text-xs px-3 py-1.5 rounded-lg bg-gradient-to-r from-sky-500/20 to-indigo-500/20 border border-sky-400/40 text-sky-200 hover:from-sky-500/30 hover:to-indigo-500/30 transition font-medium flex items-center gap-1.5 shadow-sm"
            data-testid="test-phone-push-btn"
          >
            📱 Test iPhone Push
          </button>
        </div>
      </header>

      {/* Push Toast Notification */}
      {pushToast && (
        <div className="w-full max-w-5xl mt-3 px-4 py-2.5 rounded-xl bg-sky-950/80 border border-sky-500/40 text-sky-200 text-xs flex items-center justify-between animate-fadeIn backdrop-blur-md">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-sky-400 animate-ping" />
            <span>{pushToast}</span>
          </div>
          <button
            onClick={() => setPushToast(null)}
            className="text-neutral-400 hover:text-white text-sm px-1.5 py-0.5"
          >
            ✕
          </button>
        </div>
      )}

      {/* Venue Banner — always visible */}
      <div className="w-full max-w-5xl mt-4">
        <TheatreSearch />
      </div>

      {/* Breadcrumb Navigation */}
      <nav
        className="w-full max-w-5xl my-5 flex flex-wrap items-center justify-between gap-3 bg-neutral-900/80 border border-neutral-800 rounded-xl px-4 py-2.5 backdrop-blur-md text-xs"
        aria-label="Booking Pipeline Breadcrumbs"
        data-testid="booking-pipeline-breadcrumbs"
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Back button */}
          {stage !== 'CALENDAR' && (
            <button
              onClick={handleBack}
              type="button"
              className="mr-2 px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 font-medium transition flex items-center gap-1"
              data-testid="pipeline-back-button"
            >
              ← Back
            </button>
          )}

          {/* Fixed venue crumb */}
          <span className="font-semibold text-neutral-300">
            AMC Tysons Corner 16
          </span>

          {/* Breadcrumb: Date */}
          <span className="text-neutral-600">/</span>
          <button
            onClick={() => setStage('CALENDAR')}
            className={`transition ${
              stage === 'CALENDAR'
                ? 'text-amber-400 font-bold'
                : 'text-neutral-400 hover:text-white'
            }`}
            data-testid="breadcrumb-date"
          >
            {selectedDate || 'Pick a Date'}
          </button>

          {/* Breadcrumb: Showtimes */}
          {selectedDate && (
            <>
              <span className="text-neutral-600">/</span>
              <button
                onClick={() => setStage('SHOWTIMES')}
                className={`transition ${
                  stage === 'SHOWTIMES'
                    ? 'text-amber-400 font-bold'
                    : 'text-neutral-400 hover:text-white'
                }`}
                data-testid="breadcrumb-showtimes"
              >
                {selectedShowtime && selectedMovie
                  ? `${selectedMovie.title} (${selectedShowtime.time})`
                  : 'Showtimes'}
              </button>
            </>
          )}

          {/* Breadcrumb: Seatmap */}
          {selectedShowtime && selectedMovie && (
            <>
              <span className="text-neutral-600">/</span>
              <button
                onClick={() => setStage('SEATMAP')}
                className={`transition ${
                  stage === 'SEATMAP'
                    ? 'text-amber-400 font-bold'
                    : 'text-neutral-400 hover:text-white'
                }`}
                data-testid="breadcrumb-seatmap"
              >
                Seatmap
              </button>
            </>
          )}
        </div>

        <div
          className="text-[11px] font-mono text-neutral-400 uppercase tracking-wider"
          data-testid="current-stage-badge"
        >
          Stage: <span className="text-white font-bold">{stage}</span>
        </div>
      </nav>

      {/* Main Content */}
      <div className="w-full max-w-5xl flex flex-col gap-6">

        {/* Stage: Date Picker */}
        {stage === 'CALENDAR' && (
          <section data-testid="stage-calendar-picker">
            <CalendarPicker
              selectedDate={selectedDate}
              onSelectDate={handleSelectDate}
              minDate={todayStr()}
              maxDate="2026-12-26"
              availableDates={Object.keys(tysonsDb.dates)}
            />
          </section>
        )}

        {/* Stage: Showtime Schedule */}
        {stage === 'SHOWTIMES' && (
          <section data-testid="stage-showtime-schedule" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between text-xs text-neutral-400 bg-neutral-900/60 p-3 rounded-xl border border-neutral-800">
              <span>
                Date: <strong className="text-white">{selectedDate}</strong>
              </span>
              <button
                onClick={() => setStage('CALENDAR')}
                className="text-amber-400 hover:underline"
              >
                Change Date
              </button>
            </div>

            <ShowtimeSchedule
              theatreId={selectedTheatre.id}
              date={selectedDate}
              selectedShowtimeId={selectedShowtime?.id}
              onSelectShowtime={handleSelectShowtime}
            />
          </section>
        )}

        {/* Stage: Seatmap Canvas */}
        {stage === 'SEATMAP' && (
          <section data-testid="stage-seatmap-canvas" className="flex flex-col gap-6">
            {/* Seatmap Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-neutral-900/80 border border-neutral-800 rounded-2xl p-4">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>{selectedMovie?.title || 'Now Showing'}</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-neutral-800 text-neutral-300 font-normal">
                    {selectedShowtime?.time}
                  </span>
                </h2>
                <p className="text-xs text-neutral-400 mt-0.5 flex flex-wrap items-center gap-2">
                  <span>
                    {selectedTheatre.name} · {liveMetadata?.auditoriumName || activeAuditorium.name} ({liveMetadata?.totalSeats || activeAuditorium.totalPhysicalCapacity} physical seats)
                  </span>
                  {liveMetadata?.isLive && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1"
                      data-testid="live-amc-seat-badge"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      Live AMC Patron Seats ({liveMetadata.availableSeats} Available / {liveMetadata.occupiedSeats} Reserved)
                    </span>
                  )}
                  {liveMetadata?.churnModel && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40 flex items-center gap-1"
                      data-testid="pytorch-churn-badge"
                      title={`Scored live by FastAPI PyTorch backend (${liveMetadata.churnModel})`}
                    >
                      🧠 PyTorch Live ({liveMetadata.churnModel})
                    </span>
                  )}
                  {isHydrating && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/20 text-sky-300 border border-sky-500/40 animate-pulse"
                      data-testid="hydrating-amc-seat-badge"
                    >
                      ⚡ Sniffing Live AMC Seating...
                    </span>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => setHeatmapMode((prev) => !prev)}
                  className={`text-xs px-3 py-1.5 rounded-lg font-semibold border transition ${
                    heatmapMode
                      ? 'bg-amber-500 text-black border-amber-400 shadow-lg shadow-amber-500/20'
                      : 'bg-neutral-800 text-neutral-300 border-neutral-700 hover:bg-neutral-700'
                  }`}
                  data-testid="toggle-heatmap-btn"
                >
                  {heatmapMode ? '🔥 Heatmap Active' : '📊 ML Heatmap'}
                </button>
              </div>
            </div>

            {/* Drop Alert Banner */}
            {latestDrop && (
              <div
                className={`w-full p-4 rounded-xl border flex flex-col sm:flex-row items-center justify-between gap-4 animate-pulse ${
                  isTargetDrop
                    ? 'border-emerald-500/80 bg-emerald-500/15 shadow-xl shadow-emerald-500/20'
                    : 'border-amber-500/50 bg-amber-500/10'
                }`}
                data-testid="reclamation-drop-banner"
              >
                <div className="flex items-center gap-3">
                  <span className="text-2xl">{isTargetDrop ? '🎯' : '⚡'}</span>
                  <div>
                    <div
                      className={`text-sm font-bold ${
                        isTargetDrop ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {isTargetDrop ? 'WATCHLIST SEAT OPENED: ' : 'RECLAMATION DROP: '}
                      {latestDrop.movie_title}
                    </div>
                    <div className="text-xs text-neutral-300">
                      Row {latestDrop.seat.row}, Seat {latestDrop.seat.number} vacated! Confidence:{' '}
                      {(latestDrop.drop_probability * 100).toFixed(0)}%
                      {isTargetDrop && (
                        <strong className="text-emerald-300 ml-1.5 font-semibold">
                          ★ Matches your multi-seat watchlist!
                        </strong>
                      )}
                    </div>
                  </div>
                </div>
                <a
                  href={latestDrop.checkout_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`px-4 py-2 rounded-lg font-bold text-xs transition ${
                    isTargetDrop
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-lg shadow-emerald-500/30'
                      : 'bg-amber-500 hover:bg-amber-400 text-black'
                  }`}
                >
                  Claim Seat Immediately →
                </a>
              </div>
            )}

            {/* SVG Auditorium Canvas */}
            <div data-testid="auditorium-canvas-wrapper">
              <AuditoriumCanvas
                seats={activeSeats}
                totalRows={activeAuditorium.totalRows}
                totalCols={activeAuditorium.totalCols}
                screenFormat={activeAuditorium.screenFormat}
                latestDrop={latestDrop}
                heatmapMode={heatmapMode}
                onSeatClick={handleSeatClick}
                onSeatToggle={handleSeatToggle}
                selectedSeat={selectedSeat}
                selectedSeats={selectedSeats}
              />
            </div>

            {/* Watchlist Save Feedback Toast */}
            {watchlistToast && (
              <div
                className="w-full px-4 py-2.5 rounded-xl bg-sky-950/90 border border-sky-500/40 text-sky-200 text-xs font-medium"
                data-testid="watchlist-update-toast"
              >
                {watchlistToast}
              </div>
            )}

            {/* Multi-Seat Target Watchlist Dock */}
            {(selectedSeats.length > 0 || isEditingSavedAlert) && (
              <div
                className="w-full bg-neutral-900/95 border border-sky-500/40 rounded-2xl p-4 shadow-2xl backdrop-blur-md flex flex-col md:flex-row items-center justify-between gap-4 animate-fadeIn"
                data-testid="multi-seat-watchlist-dock"
              >
                <div className="flex flex-col gap-1.5 w-full md:w-auto">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-white flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                      {isEditingSavedAlert
                        ? `Saved Showtime Alert (${savedShowtimeAlerts.length} Armed → ${selectedSeats.length} Selected)`
                        : `Watchlist Target Pool (${selectedSeats.length} Seats Selected)`}
                    </span>
                    {selectedSeats.length > 0 && (
                      <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                        ⚡ Combined Drop Prob: {(effectiveCombinedProb * 100).toFixed(0)}%
                      </span>
                    )}
                    {isEditingSavedAlert && !hasUnsavedWatchlistChanges && (
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        ✓ Synced with Cloud Redis
                      </span>
                    )}
                    {addedWatchlistSeats.length > 0 && isEditingSavedAlert && (
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                        +{addedWatchlistSeats.length} added
                      </span>
                    )}
                    {removedWatchlistAlerts.length > 0 && isEditingSavedAlert && (
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/40">
                        -{removedWatchlistAlerts.length} removed
                      </span>
                    )}
                    {selectedSeats.length >= 2 && (
                      <div className="flex items-center gap-1 bg-neutral-950/70 border border-neutral-800 rounded-lg p-0.5">
                        <button
                          type="button"
                          data-testid="dock-mode-any-seat"
                          onClick={() => setWatchlistAlertMode('ANY_SEAT')}
                          className={`text-[10px] px-2 py-0.5 rounded font-bold transition ${
                            watchlistAlertMode === 'ANY_SEAT'
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                              : 'text-neutral-400 hover:text-neutral-200'
                          }`}
                        >
                          Any Seat
                        </button>
                        <button
                          type="button"
                          data-testid="dock-mode-consecutive-group"
                          onClick={() => setWatchlistAlertMode('CONSECUTIVE_GROUP')}
                          className={`text-[10px] px-2 py-0.5 rounded font-bold transition ${
                            watchlistAlertMode === 'CONSECUTIVE_GROUP'
                              ? 'bg-violet-500/25 text-violet-200 border border-violet-400/50'
                              : 'text-neutral-400 hover:text-neutral-200'
                          }`}
                        >
                          Consecutive Only
                        </button>
                        {watchlistAlertMode === 'CONSECUTIVE_GROUP' && (
                          <div className="flex items-center gap-0.5 pl-1 border-l border-neutral-800">
                            {[2, 3, 4, 5, 6].map((sz) => (
                              <button
                                key={sz}
                                type="button"
                                data-testid={`dock-min-size-${sz}`}
                                onClick={() => setWatchlistMinGroupSize(sz)}
                                className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold transition ${
                                  watchlistMinGroupSize === sz
                                    ? 'bg-violet-500 text-white'
                                    : 'text-neutral-400 hover:text-white'
                                }`}
                              >
                                {sz}+
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap max-h-32 overflow-y-auto pr-1">
                    {selectedSeats.map((s) => {
                      const seatKey = `${s.row}${s.number}`;
                      const isNewlyAdded = isEditingSavedAlert && !savedAlertKeySet.has(seatKey);
                      return (
                        <span
                          key={`${s.row}-${s.number}`}
                          className={`text-[11px] px-2 py-0.5 rounded-lg border font-mono flex items-center gap-1 ${
                            isNewlyAdded
                              ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-200'
                              : 'bg-neutral-800 border-neutral-700 text-neutral-200'
                          }`}
                        >
                          <span>
                            {s.row}
                            {s.number}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSeatToggle(s)}
                            className="text-neutral-400 hover:text-white ml-0.5 font-bold"
                            title="Remove seat from target pool"
                          >
                            ×
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full md:w-auto justify-end flex-wrap">
                  <button
                    type="button"
                    onClick={handleSelectPrimeBox}
                    className="text-xs px-3 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 font-medium transition"
                    data-testid="quick-select-prime-btn"
                  >
                    + Prime Box
                  </button>
                  {hasUnsavedWatchlistChanges && (
                    <button
                      type="button"
                      onClick={handleRevertWatchlistChanges}
                      className="text-xs px-3 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-sky-300 border border-sky-500/30 font-medium transition"
                      data-testid="revert-watchlist-btn"
                    >
                      Revert
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSeats([]);
                      setSelectedSeat(null);
                    }}
                    className="text-xs px-3 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-400 hover:text-white transition"
                  >
                    Clear
                  </button>
                  {isEditingSavedAlert ? (
                    <button
                      type="button"
                      disabled={!hasUnsavedWatchlistChanges || isSavingWatchlist}
                      onClick={handleSaveWatchlistChanges}
                      className={`text-xs px-4 py-2 rounded-xl font-bold transition flex items-center gap-1.5 ${
                        hasUnsavedWatchlistChanges
                          ? 'bg-amber-500 hover:bg-amber-400 text-black shadow-lg shadow-amber-500/20'
                          : 'bg-neutral-800 text-neutral-500 border border-neutral-700 cursor-not-allowed'
                      }`}
                      data-testid="update-watchlist-btn"
                    >
                      <span>💾</span>
                      <span>
                        {isSavingWatchlist
                          ? 'Saving...'
                          : selectedSeats.length === 0 && hasUnsavedWatchlistChanges
                            ? 'Save Changes (Disarm All)'
                            : `Update Showtime Alert (${selectedSeats.length})`}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsAlertModalOpen(true)}
                      className="text-xs px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold shadow-lg shadow-amber-500/20 transition flex items-center gap-1.5"
                      data-testid="arm-watchlist-btn"
                    >
                      <span>🔔</span>
                      <span>Arm Watchlist ({selectedSeats.length})</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Selected Seat Alert Modal & Inspector */}
            {(isAlertModalOpen || (!isEditingSavedAlert && selectedSeat && selectedSeats.length <= 1)) && (
              <SeatAlertModal
                seat={selectedSeat}
                seats={selectedSeats}
                showtime={selectedShowtime}
                movie={selectedMovie}
                theatreName={selectedTheatre.name}
                auditoriumName={activeAuditorium.name}
                initialAlertMode={watchlistAlertMode}
                initialMinGroupSize={watchlistMinGroupSize}
                onClose={() => {
                  setIsAlertModalOpen(false);
                  setSelectedSeat(null);
                  refreshAlertCount();
                }}
                onArmAlerts={(armed) => {
                  setWatchedSeats(armed);
                  if (selectedShowtime?.id) {
                    loadShowtimeSavedAlerts(selectedShowtime.id, activeSeats, false);
                  }
                  refreshAlertCount();
                }}
                onAlertConfigChange={(meta) => {
                  setWatchlistAlertMode(meta.alertMode);
                  setWatchlistMinGroupSize(meta.minGroupSize);
                }}
              />
            )}
          </section>
        )}
      </div>

      {/* Global Patron Account & Activation Modal */}
      <UserAccountModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
      />

      {/* Saved Alerts Dashboard Drawer */}
      <SavedAlertsDrawer
        isOpen={isAlertsDrawerOpen}
        onSelectShowtime={(showtimeId, group) => handleOpenSavedShowtime(showtimeId, group)}
        onClose={() => {
          setIsAlertsDrawerOpen(false);
          refreshAlertCount();
        }}
      />
    </main>
  );
}
