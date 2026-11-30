// apps/web/src/components/SavedAlertsDrawer.tsx
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useUser } from '../context/UserContext';
import { AlertRecord } from '../app/api/alerts/route';
import { removeAlert as removeLocalAlert } from './SeatAlertModal';

export interface SavedAlertsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectShowtime?: (showtimeId: string) => void;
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

  if (!isOpen) return null;

  const handleDisarmAlert = async (alert: AlertRecord) => {
    setActionMessage(`Disarming alert for Row ${alert.row}, Seat ${alert.seatNumber}...`);
    try {
      // 1. Remove from local storage
      removeLocalAlert(alert.showtimeId, alert.row, alert.seatNumber);

      // 2. Remove from Cloud Redis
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
                  {alerts.length} Active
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
                <span>Active 24/7 Watchlist Targets</span>
                <button
                  onClick={fetchAlerts}
                  className="text-sky-400 hover:text-sky-300 text-[11px] underline flex items-center gap-1"
                >
                  ↻ Refresh
                </button>
              </div>

              {alerts.map((a) => {
                const isDropped = a.status === 'DROPPED';
                const amcBookingUrl = `https://www.amctheatres.com/showtimes/${a.showtimeId}/seats`;

                return (
                  <div
                    key={a.id}
                    className="p-4 rounded-xl bg-neutral-800/70 border border-neutral-700/60 hover:border-neutral-600 transition space-y-3 relative overflow-hidden"
                    data-testid={`alert-card-${a.id}`}
                  >
                    {/* Status Top Strip */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            isDropped
                              ? 'bg-amber-400 animate-ping'
                              : 'bg-emerald-400 animate-pulse'
                          }`}
                        />
                        <span
                          className={`text-xs font-mono font-bold uppercase ${
                            isDropped ? 'text-amber-300' : 'text-emerald-300'
                          }`}
                        >
                          {isDropped ? '⚡ VACANCY DROPPED — AVAILABLE NOW' : 'ARMED & WATCHING'}
                        </span>
                      </div>

                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-neutral-900 text-neutral-400 border border-neutral-800">
                        {a.format || 'STANDARD'}
                      </span>
                    </div>

                    {/* Movie & Showtime Details */}
                    <div>
                      <h4 className="text-sm font-black text-white">{a.movieTitle}</h4>
                      <p className="text-xs text-neutral-300 mt-0.5">
                        {a.showtime} · {a.auditoriumName}
                      </p>
                    </div>

                    {/* Seat & Probability Badge */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-neutral-700/40 text-xs">
                      <div className="px-2.5 py-1 rounded bg-neutral-900 border border-neutral-700 text-white font-mono font-bold flex items-center gap-1.5">
                        <span>Row {a.row}, Seat {a.seatNumber}</span>
                        {a.isPrime && (
                          <span className="text-[10px] text-amber-300 font-bold">★ PRIME</span>
                        )}
                      </div>

                      {a.dropProbability !== undefined && (
                        <div className="px-2 py-1 rounded bg-sky-950/60 border border-sky-500/30 text-sky-300 text-[11px] font-mono">
                          {Math.round(a.dropProbability * 100)}% Drop Likelihood
                        </div>
                      )}
                    </div>

                    {/* Push Channel */}
                    <div className="text-[11px] text-neutral-400 font-mono truncate">
                      Target: <span className="text-neutral-300">ntfy.sh/{a.topic}</span>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2 pt-2 border-t border-neutral-700/50">
                      <a
                        href={amcBookingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 py-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold text-center transition shadow flex items-center justify-center gap-1.5"
                      >
                        <span>🎟️</span>
                        <span>{isDropped ? 'Book Now on AMC' : 'View on AMC'}</span>
                      </a>

                      <button
                        onClick={() => handleDisarmAlert(a)}
                        title="Cancel monitoring for this seat"
                        className="py-1.5 px-3 rounded-lg bg-neutral-700 hover:bg-red-950/80 hover:text-red-300 border border-neutral-600 hover:border-red-500/40 text-neutral-300 text-xs font-medium transition"
                      >
                        Disarm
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
