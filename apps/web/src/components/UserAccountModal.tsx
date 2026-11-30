// apps/web/src/components/UserAccountModal.tsx
'use client';

import React, { useState } from 'react';
import { useUser, PRESET_ACCOUNTS } from '../context/UserContext';

export interface UserAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const UserAccountModal: React.FC<UserAccountModalProps> = ({ isOpen, onClose }) => {
  const { user, login, logout, updateUserTopic } = useUser();
  const [codeInput, setCodeInput] = useState<string>('');
  const [topicInput, setTopicInput] = useState<string>('');
  const [isEditingTopic, setIsEditingTopic] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isTestingPush, setIsTestingPush] = useState<boolean>(false);

  if (!isOpen) return null;

  const handleQuickLogin = async (code: string) => {
    setStatusMessage(`Activating account ${code}...`);
    const profile = await login(code);
    setStatusMessage(`✅ Activated ${profile.handle}!`);
    setTimeout(() => {
      setStatusMessage(null);
      onClose();
    }, 1200);
  };

  const handleCustomLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim()) return;
    setStatusMessage(`Activating ${codeInput.trim()}...`);
    const profile = await login(codeInput);
    setStatusMessage(`✅ Welcome, ${profile.handle}!`);
    setCodeInput('');
    setTimeout(() => {
      setStatusMessage(null);
      onClose();
    }, 1200);
  };

  const handleSaveTopic = () => {
    if (!topicInput.trim()) return;
    updateUserTopic(topicInput.trim());
    setIsEditingTopic(false);
    setStatusMessage('✅ Notification channel updated!');
    setTimeout(() => setStatusMessage(null), 3000);
  };

  const handleTestNotification = async () => {
    if (!user) return;
    setIsTestingPush(true);
    setStatusMessage('Dispatching test alert to your device...');
    try {
      const res = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: user.topic,
          movieTitle: 'PrimeSeat Account Test',
          row: 'E',
          seatNumber: 9,
          auditorium: 'Auditorium 9 Dolby Cinema',
        }),
      });
      const data = await res.json();
      if (data.success) {
        setStatusMessage(`⚡ Alert sent to ntfy topic: ${user.topic}`);
      } else {
        setStatusMessage(`Error: ${data.error || 'Failed to dispatch alert'}`);
      }
    } catch {
      setStatusMessage('Network error dispatching alert');
    } finally {
      setIsTestingPush(false);
      setTimeout(() => setStatusMessage(null), 4000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-neutral-900 border border-neutral-700/80 rounded-2xl p-6 shadow-2xl relative overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between pb-4 border-b border-neutral-800">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">👤</span>
            <div>
              <h2 className="text-base font-bold text-white tracking-tight">
                Patron Identity & Sync
              </h2>
              <p className="text-xs text-neutral-400">
                Cloud Redis Session & Cross-Device Alerts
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

        {/* Status Message */}
        {statusMessage && (
          <div className="mt-4 px-3.5 py-2 rounded-xl bg-sky-950/80 border border-sky-500/40 text-sky-200 text-xs font-medium animate-fadeIn">
            {statusMessage}
          </div>
        )}

        {/* Logged In View */}
        {user ? (
          <div className="mt-5 space-y-4">
            <div className="p-4 rounded-xl bg-neutral-800/80 border border-neutral-700/60 relative">
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-lg text-white">{user.handle}</span>
                    {user.isVip && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                        👑 VIP PATRON
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-mono text-neutral-400 mt-0.5">
                    ID: {user.id}
                  </p>
                  <p className="text-xs font-mono text-sky-400 mt-0.5">
                    Code: {user.activationCode}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-[11px] font-mono">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  CONNECTED
                </div>
              </div>

              {/* Notification Channel */}
              <div className="mt-4 pt-3 border-t border-neutral-700/50">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-neutral-400">Mobile Push Channel:</span>
                  {!isEditingTopic && (
                    <button
                      onClick={() => {
                        setTopicInput(user.topic);
                        setIsEditingTopic(true);
                      }}
                      className="text-sky-400 hover:text-sky-300 text-[11px] underline"
                    >
                      Edit
                    </button>
                  )}
                </div>

                {isEditingTopic ? (
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="text"
                      value={topicInput}
                      onChange={(e) => setTopicInput(e.target.value)}
                      placeholder="ntfy topic name"
                      className="flex-1 bg-black/60 border border-neutral-700 rounded-lg px-2.5 py-1 text-xs text-white font-mono focus:outline-none focus:border-sky-500"
                    />
                    <button
                      onClick={handleSaveTopic}
                      className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setIsEditingTopic(false)}
                      className="px-2 py-1 bg-neutral-700 text-neutral-300 rounded-lg text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <p className="text-xs font-mono text-neutral-200 mt-1 break-all bg-black/40 p-2 rounded border border-neutral-800">
                    https://ntfy.sh/{user.topic}
                  </p>
                )}
              </div>
            </div>

            {/* Test Push Button */}
            <button
              onClick={handleTestNotification}
              disabled={isTestingPush}
              className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-500 hover:to-indigo-500 text-white text-xs font-bold transition flex items-center justify-center gap-2 shadow-lg disabled:opacity-50"
            >
              <span>📱</span>
              <span>{isTestingPush ? 'Sending Test Alert...' : 'Send Test Alert to Phone & Watch'}</span>
            </button>

            {/* Switch Account */}
            <div className="pt-2 flex justify-between items-center text-xs text-neutral-400">
              <span>Saved alerts sync automatically.</span>
              <button
                onClick={logout}
                className="text-red-400 hover:text-red-300 underline font-medium"
              >
                Sign Out / Switch Account
              </button>
            </div>
          </div>
        ) : (
          /* Logged Out / Activation View */
          <div className="mt-5 space-y-4">
            <p className="text-xs text-neutral-300 leading-relaxed">
              Activate an account or enter a code to sync your watched seats and receive real-time push alerts on your phone and laptop.
            </p>

            {/* Quick Presets */}
            <div className="space-y-2">
              <span className="text-[11px] font-bold text-neutral-400 uppercase tracking-wider">
                Quick Activation Accounts
              </span>
              {Object.entries(PRESET_ACCOUNTS).map(([code, p]) => (
                <button
                  key={code}
                  onClick={() => handleQuickLogin(code)}
                  className="w-full text-left p-3 rounded-xl bg-neutral-800/80 hover:bg-neutral-800 border border-neutral-700/70 hover:border-sky-500/50 transition group flex items-center justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-xs text-white group-hover:text-sky-300 transition">
                        {p.handle}
                      </span>
                      {p.isVip && (
                        <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          VIP
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-neutral-400">
                      Code: {code} · Channel: {p.topic}
                    </span>
                  </div>
                  <span className="text-xs font-bold text-sky-400 opacity-0 group-hover:opacity-100 transition">
                    Activate →
                  </span>
                </button>
              ))}
            </div>

            {/* Custom Code Form */}
            <form onSubmit={handleCustomLogin} className="pt-2 border-t border-neutral-800 space-y-2">
              <label className="block text-[11px] font-bold text-neutral-400 uppercase tracking-wider">
                Or Enter Custom Code / Handle
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="e.g. VISHNU-PRIME or your name"
                  className="flex-1 bg-black/60 border border-neutral-700 rounded-xl px-3 py-2 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="submit"
                  disabled={!codeInput.trim()}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold transition"
                >
                  Activate
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
