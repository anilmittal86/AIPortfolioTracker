'use client';

import { Lock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { AppNav } from '@/components/app-nav';
import { dispatchNavStart } from '@/components/nav-progress';

interface AdminLoginGateProps {
  configured: boolean;
}

export function AdminLoginGate({ configured }: AdminLoginGateProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !configured) return;

    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(body.error ?? 'Authentication failed.');
        setSubmitting(false);
        return;
      }

      dispatchNavStart();
      window.location.assign('/admin');
    } catch {
      setError('Network error while verifying admin password.');
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen overflow-x-clip bg-[#F9F9FB] text-zinc-950 dark:bg-zinc-950 dark:text-zinc-50">
      <AppNav active="admin" />

      <main className="mx-auto max-w-md px-4 py-16 sm:px-6 sm:py-24">
        <div className="rounded-xl border border-zinc-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03),0_1px_1px_rgba(0,0,0,0.02)] sm:p-6 dark:border-zinc-800/90 dark:bg-zinc-900 dark:shadow-none">
          <div className="border-b border-zinc-100 pb-4 dark:border-zinc-800">
            <div className="flex items-center gap-2 text-zinc-950 dark:text-zinc-50">
              <Lock className="h-4 w-4 shrink-0 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
              <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500">
                Admin Access
              </p>
            </div>
            <h1 className="mt-2 text-lg font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50">
              Unlock Admin Workspace
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Enter your admin password to generate, rename, delete, or sync
              portfolios.
            </p>
          </div>

          {!configured ? (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-amber-200/80 bg-amber-50/70 p-3.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
            >
              Admin password is not configured. Set{' '}
              <code className="font-mono font-medium">ADMIN_PASSWORD</code> in
              your environment variables to enable the admin workspace.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="admin-password"
                  className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-400 dark:text-zinc-500"
                >
                  Admin Password
                </label>
                <input
                  id="admin-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter ADMIN_PASSWORD"
                  className="mt-1.5 flex h-11 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
                />
              </div>

              {error ? (
                <p
                  role="alert"
                  className="text-xs text-rose-700 dark:text-rose-400"
                >
                  {error}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] h-11 w-full items-center justify-center rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-50 sm:h-9 sm:min-h-0 dark:bg-zinc-100 dark:text-zinc-950"
              >
                {submitting ? 'Verifying...' : 'Unlock Admin'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
