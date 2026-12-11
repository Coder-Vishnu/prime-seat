// apps/web/src/components/SavedAlertsDrawer.tsx
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useUser } from '../context/UserContext';
import { AlertRecord } from '../app/api/alerts/route';
import { removeAlert as removeLocalAlert } from './SeatAlertModal';
import { formatShowtimeDateLabel } from '../lib/ntfy';

export interface ShowtimeAlertGroup {
  showtimeId: string;
  movieTitle: string;
  showDateRaw?: string;
  showDateLabel: string;
  showtime: string;
  format: string;
  auditoriumName: string;
  topic: string;
  alerts: AlertRecord[];
  droppedCount: number;
  alertMode: 'ANY_SEAT' | 'CONSECUTIVE_GROUP';
  minGroupSize: number;
}

export interface SavedAlertsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectShowtime?: (showtimeId: string, group?: ShowtimeAlertGroup) => void;
}

const COMPACT_SEAT_LIMIT = 18;

function compareAlertsBySeat(a: AlertRecord, b: AlertRecord): number {
  const rowCmp = String(a.row || '').localeCompare(String(b.row || ''));
  if (rowCmp !== 0) return rowCmp;
  return (a.seatNumber || 0) - (b.seatNumber || 0);
}

export const SavedAlertsDrawer: React.FC<SavedAlertsDrawerProps> = ({
  isOpen,
  onClose,
  onSelectShowtime,
}) => {
  const { user } = useUser();
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [expandedShowtimes, setExpandedShowtimes] = useState<Record<string, boolean>>({});

  const fetchAlerts = useCallback(async () => {
    if (!user?.id) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(`/api/alerts?userId=${encodeURIComponent(user.id)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success && Array.isArray(data.alerts)) {
          setAlerts(data.alerts);
        }
      }
    } catch (err) {
      console.warn('Failed to fetch user alerts:', err);
    } finally {
      setIsLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (isOpen) {
      fetchAlerts();
    }
  }, [isOpen, fetchAlerts]);

  const groupedShowtimes = useMemo<ShowtimeAlertGroup[]>(() => {
    const byShowtime = new Map<string, AlertRecord[]>();
    for (const alert of alerts) {
      const key = String(alert.showtimeId || 'unknown');
      const arr = byShowtime.get(key) || [];
      arr.push(alert);
      byShowtime.set(key, arr);
    }

    const groups: ShowtimeAlertGroup[] = [];
    for (const [showtimeId, groupAlerts] of byShowtime.entries()) {
      const sorted = [...groupAlerts].sort(compareAlertsBySeat);
      const first = sorted[0];
      const droppedCount = sorted.filter((a) => a.status === 'DROPPED').length;
      const dateRaw = sorted.find((a) => a.showDate)?.showDate;
      const consecutiveRecord = sorted.find((a) => a.alertMode === 'CONSECUTIVE_GROUP');
      const alertMode: 'ANY_SEAT' | 'CONSECUTIVE_GROUP' = consecutiveRecord
        ? 'CONSECUTIVE_GROUP'
        : 'ANY_SEAT';
      const minGroupSize = consecutiveRecord
        ? Math.max(2, Number(consecutiveRecord.minGroupSize) || 2)
        : 2;
      groups.push({
        showtimeId,
        movieTitle: first.movieTitle || 'Featured Movie',
        showDateRaw: dateRaw,
        showDateLabel: dateRaw ? formatShowtimeDateLabel(dateRaw) : '',
        showtime: first.showtime || '',
        format: first.format || 'STANDARD',
        auditoriumName: first.auditoriumName || '',
        topic: first.topic || process.env.NEXT_PUBLIC_NTFY_TOPIC || 'prime-seat-alerts',
        alerts: sorted,
        droppedCount,
        alertMode,
        minGroupSize,
      });
    }

    // Show showtimes with dropped seats first, then largest watchlist groups
    groups.sort((a, b) => {
      if (b.droppedCount !== a.droppedCount) return b.droppedCount - a.droppedCount;
      if (b.alerts.length !== a.alerts.length) return b.alerts.length - a.alerts.length;
      return a.movieTitle.localeCompare(b.movieTitle);
    });

    return groups;
  }, [alerts]);

  if (!isOpen) return null;

  const handleDisarmAlert = async (alert: AlertRecord) => {
    setActionMessage(`Disarming alert for Row ${alert.row}, Seat ${alert.seatNumber}...`);
    try {
      removeLocalAlert(alert.showtimeId, alert.row, alert.seatNumber);

      const res = await fetch('/api/alerts', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: alert.id,
          userId: alert.userId,
          showtimeId: alert.showtimeId,
          row: alert.row,
          seatNumber: alert.seatNumber,
        }),
      });

      if (res.ok) {
        setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
        setActionMessage(`✓ Alert disarmed for ${alert.movieTitle} (Row ${alert.row}${alert.seatNumber})`);
      } else {
        setActionMessage('Failed to disarm alert in Cloud Redis');
      }
    } catch {
      setActionMessage('Network error disarming alert');
    } finally {
      setTimeout(() => setActionMessage(null), 3000);
    }
  };

  const handleDisarmShowtimeGroup = async (group: ShowtimeAlertGroup) => {
    const count = group.alerts.length;
    if (count === 1) {
      await handleDisarmAlert(group.alerts[0]);
      return;
    }

    setActionMessage(`Disarming all ${count} alerts for ${group.movieTitle}...`);
    try {
      group.alerts.forEach((a) => removeLocalAlert(a.showtimeId, a.row, a.seatNumber));

      const res = await fetch('/api/alerts', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: group.alerts.map((a) => ({
            id: a.id,
            userId: a.userId,
            showtimeId: a.showtimeId,
            row: a.row,
            seatNumber: a.seatNumber,
          })),
        }),
      });

      if (res.ok) {
        const removeIds = new Set(group.alerts.map((a) => a.id));
        setAlerts((prev) => prev.filter((a) => !removeIds.has(a.id)));
        setActionMessage(`✓ Disarmed all ${count} alerts for ${group.movieTitle}`);
      } else {
        setActionMessage('Failed to disarm showtime alerts in Cloud Redis');
      }
    } catch {
      setActionMessage('Network error disarming showtime alerts');
    } finally {
      setTimeout(() => setActionMessage(null), 3000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/80 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
      data-testid="saved-alerts-drawer-backdrop"
    >
      <div
        className="w-full max-w-lg bg-neutral-900 border-l border-neutral-800 h-full flex flex-col shadow-2xl relative overflow-hidden animate-slideInRight"
        onClick={(e) => e.stopPropagation()}
        data-testid="saved-alerts-drawer"
      >
        {/* Top Header */}
        <div className="p-5 border-b border-neutral-800 flex items-center justify-between bg-neutral-900/90 sticky top-0 z-10 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <span className="text-2xl">🔔</span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white tracking-tight">
                  Saved Alerts Dashboard
                </h2>
                <span className="text-xs px-2 py-0.5 rounded-full font-mono font-bold bg-neutral-800 text-neutral-300 border border-neutral-700">
                  {alerts.length} Seats · {groupedShowtimes.length} {groupedShowtimes.length === 1 ? 'Show' : 'Shows'}
                </span>
              </div>
              <p className="text-xs text-neutral-400 mt-0.5">
                Monitoring Patron: <span className="text-sky-400 font-semibold">{user?.handle || 'Patron'}</span>
                {user?.isVip && ' (👑 VIP)'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 flex items-center justify-center transition"
          >
            ✕
          </button>
        </div>

        {/* Action Message Banner */}
        {actionMessage && (
          <div className="px-5 py-2.5 bg-sky-950/90 border-b border-sky-500/40 text-sky-200 text-xs font-medium animate-fadeIn">
            {actionMessage}
          </div>
        )}

        {/* Alerts Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-20 text-neutral-400 space-y-3">
              <span className="w-6 h-6 border-2 border-sky-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-xs">Loading active alerts from Cloud Redis...</p>
            </div>
          ) : alerts.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center px-4 space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-neutral-800/80 border border-neutral-700/60 flex items-center justify-center text-3xl">
                🪑
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">No Saved Alerts Yet</h3>
                <p className="text-xs text-neutral-400 mt-1 max-w-xs leading-relaxed">
                  Click on any occupied seat in the auditorium seatmap and choose &quot;Set Churn Reclamation Alert&quot;. PrimeSeat will monitor AMC and notify your phone the second it drops!
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-neutral-400 pb-1">
                <span>Grouped by Showtime ({groupedShowtimes.length})</span>
                <button
                  onClick={fetchAlerts}
                  className="text-sky-400 hover:text-sky-300 text-[11px] underline flex items-center gap-1"
                >
                  ↻ Refresh
                </button>
              </div>

              {groupedShowtimes.map((group) => {
                const hasDropped = group.droppedCount > 0;
                const isExpanded = Boolean(expandedShowtimes[group.showtimeId]);
                const hasOverflow = group.alerts.length > COMPACT_SEAT_LIMIT;
                const visibleAlerts =
                  hasOverflow && !isExpanded
                    ? group.alerts.slice(0, COMPACT_SEAT_LIMIT)
                    : group.alerts;
                const hiddenCount = group.alerts.length - visibleAlerts.length;
                const amcBookingUrl = `https://www.amctheatres.com/showtimes/${group.showtimeId}/seats`;

                return (
                  <div
                    key={group.showtimeId}
                    className="p-4 rounded-xl bg-neutral-800/70 border border-neutral-700/60 hover:border-neutral-600 transition space-y-3 relative overflow-hidden"
                    data-testid={`showtime-alert-group-${group.showtimeId}`}
                  >
                    {/* Status Top Strip */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            hasDropped
                              ? 'bg-amber-400 animate-ping'
                              : 'bg-emerald-400 animate-pulse'
                          }`}
                        />
                        <span
                          className={`text-xs font-mono font-bold uppercase ${
                            hasDropped ? 'text-amber-300' : 'text-emerald-300'
                          }`}
                        >
                          {hasDropped
                            ? group.alertMode === 'CONSECUTIVE_GROUP'
                              ? `🔥 ${group.minGroupSize}+ TOGETHER DROPPED — AVAILABLE NOW`
                              : `⚡ ${group.droppedCount} VACANCY DROPPED — AVAILABLE NOW`
                            : group.alertMode === 'CONSECUTIVE_GROUP'
                              ? `ARMED · WAITING FOR ${group.minGroupSize}+ TOGETHER`
                              : 'ARMED & WATCHING'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {group.alertMode === 'CONSECUTIVE_GROUP' && (
                          <span
                            data-testid={`consecutive-badge-${group.showtimeId}`}
                            className="text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-400/50 font-bold"
                          >
                            CONSECUTIVE {group.minGroupSize}+ ONLY
                          </span>
                        )}
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-950/70 text-sky-300 border border-sky-500/30 font-bold">
                          {group.alerts.length} {group.alerts.length === 1 ? 'Seat' : 'Seats'}
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-neutral-900 text-neutral-400 border border-neutral-800">
                          {group.format}
                        </span>
                      </div>
                    </div>

                    {/* Movie & Showtime Details (click to inspect/edit seats on map) */}
                    <div
                      onClick={() => {
                        if (onSelectShowtime) {
                          onSelectShowtime(group.showtimeId, group);
                          onClose();
                        }
                      }}
                      className={onSelectShowtime ? 'cursor-pointer group' : ''}
                    >
                      <h4 className="text-sm font-black text-white group-hover:text-sky-300 transition">
                        {group.movieTitle}
                      </h4>
                      <p className="text-xs text-neutral-300 mt-0.5">
                        {[group.showDateLabel, group.showtime, group.auditoriumName]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>

                    {/* Seat Chips (single card view even for 70+ seats) */}
                    <div className="pt-2 border-t border-neutral-700/40 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {visibleAlerts.map((a) => {
                          const seatDropped = a.status === 'DROPPED';
                          const seatLabel =
                            group.alerts.length === 1
                              ? `Row ${a.row}, Seat ${a.seatNumber}`
                              : `${a.row}${a.seatNumber}`;

                          return (
                            <div
                              key={a.id}
                              data-testid={`alert-chip-${a.id}`}
                              className={`px-2 py-1 rounded border font-mono font-bold flex items-center gap-1.5 ${
                                seatDropped
                                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                                  : 'bg-neutral-900 border-neutral-700 text-white'
                              }`}
                            >
                              <span>{seatLabel}</span>
                              {a.isPrime && (
                                <span
                                  className="text-[10px] text-amber-300 font-bold"
                                  title="Prime center seat"
                                >
                                  ★{group.alerts.length === 1 ? ' PRIME' : ''}
                                </span>
                              )}
                              {a.dropProbability !== undefined && (
                                <span className="text-[10px] text-sky-300 font-normal">
                                  {group.alerts.length === 1
                                    ? `${Math.round(a.dropProbability * 100)}% Drop Likelihood`
                                    : `${Math.round(a.dropProbability * 100)}%`}
                                </span>
                              )}
                              {group.alerts.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleDisarmAlert(a)}
                                  aria-label={`Disarm Row ${a.row}, Seat ${a.seatNumber}`}
                                  title={`Disarm Row ${a.row}, Seat ${a.seatNumber}`}
                                  className="ml-0.5 text-neutral-400 hover:text-red-300 leading-none px-0.5"
                                >
                                  ×
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {hasOverflow && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedShowtimes((prev) => ({
                              ...prev,
                              [group.showtimeId]: !isExpanded,
                            }))
                          }
                          className="text-[11px] text-sky-400 hover:text-sky-300 underline font-medium"
                        >
                          {isExpanded
                            ? 'Show fewer seats'
                            : `Show all ${group.alerts.length} seats (+${hiddenCount} more)`}
                        </button>
                      )}
                    </div>

                    {/* Push Channel */}
                    <div className="text-[11px] text-neutral-400 font-mono truncate">
                      Target: <span className="text-neutral-300">ntfy.sh/{group.topic}</span>
                    </div>

                    {/* Group Actions */}
                    <div className="flex items-center gap-2 pt-2 border-t border-neutral-700/50">
                      <a
                        href={amcBookingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 py-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold text-center transition shadow flex items-center justify-center gap-1.5"
                      >
                        <span>🎟️</span>
                        <span>{hasDropped ? 'Book Now on AMC' : 'View on AMC'}</span>
                      </a>

                      {onSelectShowtime && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectShowtime(group.showtimeId, group);
                            onClose();
                          }}
                          data-testid={`edit-showtime-seats-${group.showtimeId}`}
                          title="Open this showtime seatmap to view and edit selected seats"
                          className="py-1.5 px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-bold transition flex items-center gap-1"
                        >
                          <span>🪑</span>
                          <span>Edit Seats</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDisarmShowtimeGroup(group)}
                        title={
                          group.alerts.length === 1
                            ? 'Cancel monitoring for this seat'
                            : `Cancel all ${group.alerts.length} seat alerts for this showtime`
                        }
                        className="py-1.5 px-3 rounded-lg bg-neutral-700 hover:bg-red-950/80 hover:text-red-300 border border-neutral-600 hover:border-red-500/40 text-neutral-300 text-xs font-medium transition"
                      >
                        {group.alerts.length === 1
                          ? 'Disarm'
                          : `Disarm All (${group.alerts.length})`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-neutral-800 bg-neutral-900/90 text-[11px] text-neutral-400 text-center">
          ⚡ Alerts are checked 24/7. When a reservation is cancelled, you receive a push notification within seconds.
        </div>
      </div>
    </div>
  );
};
