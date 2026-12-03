// apps/web/src/app/unlock/page.tsx
'use client';

import React, { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { sanitizeRedirectPath } from '@/lib/siteAuth';

function UnlockForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const nextPath = sanitizeRedirectPath(searchParams.get('next'));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || isSubmitting) return;

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.error || 'Incorrect access password.');
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch {
      setError('Network error while verifying password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-neutral-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-neutral-900 border border-neutral-800 p-6 shadow-2xl space-y-5">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center text-2xl mx-auto">
            🔒
          </div>
          <h1 className="text-xl font-black tracking-tight text-white">
            PRIME <span className="text-sky-400">SEAT</span>
          </h1>
          <p className="text-xs text-neutral-400">
            Protected dashboard. Enter the site access password to manage alerts and live telemetry.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3" data-testid="site-unlock-form">
          <div>
            <label htmlFor="site-access-password" className="sr-only">
              Access Password
            </label>
            <input
              id="site-access-password"
              type="password"
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter access password..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-950 border border-neutral-700 focus:border-sky-500 focus:outline-none text-sm text-white placeholder-neutral-500"
              data-testid="site-password-input"
            />
          </div>

          {error && (
            <div
              className="px-3 py-2 rounded-lg bg-red-950/60 border border-red-500/40 text-red-300 text-xs"
              data-testid="site-unlock-error"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !password}
            className="w-full py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-sm font-bold transition shadow-lg shadow-sky-600/20"
            data-testid="site-unlock-submit"
          >
            {isSubmitting ? 'Verifying...' : 'Unlock Prime Seat'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function UnlockPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center text-neutral-400 text-xs">
          Loading...
        </div>
      }
    >
      <UnlockForm />
    </Suspense>
  );
}
